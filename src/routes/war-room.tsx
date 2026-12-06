import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Activity, Copy, Cpu, History, Loader2, Lock, MessageCircleQuestion, Play, Repeat, Send, SkipForward, Square, ThumbsDown, ThumbsUp, Volume2, VolumeX } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import {
  ApiError, ConsultError, consultApprove, consultFeedback, consultLock, consultOpenDebate, consultStatus, consultTurn, debateTurn, getModels,
  savedContinue, savedGet, type ConsultPlan, type ConsultStatus, type SavedBudget,
} from "@/lib/api";
import { useDebateAutosave, type SaveState } from "@/hooks/use-debate-autosave";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useServerSpeech } from "@/hooks/use-server-speech";
import {
  EXTRA_ROUND_FROM, PERSONAS, ROUND_LABELS, SCHEDULE, briefToText, consultRole, followUpPrompt, personaById, positionsTable, speechForLine, systemPrompt, transcriptPrompt,
  type DebateLine, type Intensity, type PersonaId,
} from "@/lib/warRoom";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/war-room")({
  // ?d=<saved debate id> reopens a saved debate (also after a refresh in the middle of one)
  validateSearch: (s: Record<string, unknown>): { d?: string } => (typeof s["d"] === "string" && /^sd_[a-f0-9]{18}$/.test(s["d"]) ? { d: s["d"] } : {}),
  head: () => ({
    meta: [
      { title: "חדר התייעצות · Michael AI" },
      { name: "description", content: "שלושה סוכנים מתווכחים על הדילמה שלך ומסכמים תוכנית פעולה." },
    ],
  }),
  component: WarRoomPage,
});

const COLORS: Record<string, { ring: string; bg: string; text: string }> = {
  emerald: { ring: "ring-emerald-500", bg: "bg-emerald-500/10", text: "text-emerald-700 dark:text-emerald-300" },
  rose: { ring: "ring-rose-500", bg: "bg-rose-500/10", text: "text-rose-700 dark:text-rose-300" },
  sky: { ring: "ring-sky-500", bg: "bg-sky-500/10", text: "text-sky-700 dark:text-sky-300" },
};

function WarRoomPage() {
  const [dilemma, setDilemma] = useState("");
  const [intensity, setIntensity] = useState<Intensity>("calm");
  const [lines, setLines] = useState<DebateLine[]>([]);
  const [live, setLive] = useState<{ persona: PersonaId; text: string } | null>(null);
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState(0);
  const [note, setNote] = useState("");
  const [voice, setVoice] = useState(false);
  // Who is being read aloud right now: the highlight follows the voice, not the next speaker in line.
  const [reading, setReading] = useState<DebateLine["persona"] | null>(null);
  const [readingIdx, setReadingIdx] = useState<number | null>(null);
  const [model, setModel] = useState<string | null>(null);
  // Model router (server feature flag). null = the existing single-model path, unchanged.
  const [router, setRouter] = useState<ConsultStatus | null>(null);
  const [plan, setPlan] = useState<ConsultPlan | null>(null);
  const [locks, setLocks] = useState<Partial<Record<PersonaId, string>>>({});
  const debateRef = useRef<{ id: string; used: boolean } | null>(null);
  // ---------- saved debates ----------
  const { d: savedParam } = Route.useSearch();
  const navigate = useNavigate();
  const autosave = useDebateAutosave();
  const [savedInfo, setSavedInfo] = useState<{ updatedAt: number; budgets: SavedBudget[]; costUsd: number } | null>(null);
  const [askBudget, setAskBudget] = useState(false);
  const [budgetBusy, setBudgetBusy] = useState(false);
  const lastSnapRef = useRef("");
  // set while a saved debate is (being) shown: no other code may swap its budget (only the explicit "new budget" approval does)
  const savedLoadRef = useRef<boolean>(!!savedParam);
  const abortRef = useRef<AbortController | null>(null);
  const linesRef = useRef<DebateLine[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const { speak, stop, unlock } = useServerSpeech();
  // The running loop reads the CURRENT voice choice (muting mid-debate works), and a reading can be skipped.
  const voiceRef = useRef(voice);
  useEffect(() => { voiceRef.current = voice; }, [voice]);
  const skipRef = useRef<(() => void) | null>(null);
  const read = (line: DebateLine, idx: number): Promise<void> => {
    if (line.persona === "ceo") return Promise.resolve();
    const persona = line.persona;
    setReading(persona); setReadingIdx(idx);
    const sp = speechForLine(line);
    const skipped = new Promise<void>((r) => { skipRef.current = r; });
    return Promise.race([speak(`${personaById(persona).name}: ${sp.text}`, { persona, maxChars: sp.maxChars }), skipped])
      .finally(() => { skipRef.current = null; setReading(null); setReadingIdx(null); });
  };
  const skipReading = () => { stop(); skipRef.current?.(); };
  const toggleVoiceLive = () => {
    if (voice) skipReading(); else unlock();
    setVoice((v) => !v);
  };
  // One model job at a time (debate run, extra round or follow-up). Checked synchronously, so double taps in the same frame are ignored.
  const busyRef = useRef(false);
  const [askTo, setAskTo] = useState<PersonaId | null>(null);
  const [question, setQuestion] = useState("");

  useEffect(() => {
    getModels().then((r) => setModel(r.defaultModel ?? r.models[0]?.id ?? null)).catch(() => setModel(null));
    // the preview budget for the plan card is opened only for a NEW debate, never under a reopened saved one
    consultStatus().then((s) => { if (s) { setRouter(s); if (!savedLoadRef.current) void openDebate({}); } });
    return () => { abortRef.current?.abort(); stop(); };
  }, [stop]);
  useEffect(() => {
    if (readingIdx !== null) document.getElementById(`wr-line-${readingIdx}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    else endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines, live, readingIdx]);

  const commit = (next: DebateLine[]) => { linesRef.current = next; setLines(next); };

  // ---------- model router ----------
  const openDebate = async (l: Partial<Record<PersonaId, string>>): Promise<boolean> => {
    try {
      const p = await consultOpenDebate(l as Record<string, string>);
      if (savedLoadRef.current) return false; // a saved debate was opened meanwhile: never attach a fresh budget to it
      debateRef.current = { id: p.debateId, used: false }; setPlan(p); return true;
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "מנהל המודלים לא זמין"); return false; }
  };
  const changeLock = async (persona: PersonaId, m: string | null) => {
    const next = { ...locks }; if (m) next[persona] = m; else delete next[persona];
    setLocks(next);
    const d = debateRef.current; if (!d) return;
    try { setPlan(await consultLock(d.id, persona, m)); } catch (e) { toast.error(e instanceof ApiError ? e.message : "הנעילה נכשלה"); }
  };
  const routerError = (e: ConsultError, persona: PersonaId) => {
    const d = debateRef.current; const info = e.info;
    if (info.error === "budget_exceeded" && d && autosave.savedId) {
      // a saved debate continues only with a NEW budget that the owner approves (never automatically)
      toast.error(e.message, { duration: 15000, action: { label: "פתח תקציב חדש", onClick: () => setAskBudget(true) } });
      return;
    }
    if (info.error === "budget_exceeded" && d) {
      toast.error(e.message, { duration: 15000, action: { label: "אשר עוד $0.10", onClick: () => {
        consultApprove(d.id, 0.1).then((p) => { setPlan(p); toast.success("אושר. לחץ ▶ כדי להמשיך"); })
          .catch((x) => toast.error(x instanceof ApiError ? x.message : "האישור נכשל"));
      } } });
      return;
    }
    const sug = info.suggest;
    if (String(info.error).startsWith("locked_model_") && sug?.model) {
      toast.error(e.message, { duration: 15000, action: { label: `החלף ל-${sug.label ?? sug.model}`, onClick: () => { void changeLock(persona, sug.model!).then(() => toast.success("הוחלף. לחץ ▶ כדי להמשיך")); } } });
      return;
    }
    toast.error(e.message);
  };
  /** One turn through the router when it is on; otherwise the existing /api/chat call. */
  const callModel = async (persona: PersonaId, round: number, system: string, user: string, turnIndex: number, onDelta: (t: string) => void, signal: AbortSignal)
    : Promise<{ text: string; meta?: DebateLine["meta"] }> => {
    const d = debateRef.current;
    if (router && d) {
      d.used = true;
      const r = await consultTurn({ debateId: d.id, persona, role: consultRole(persona, round), system, user }, onDelta, signal);
      if (typeof r.meta.spentUsd === "number") setPlan((p) => (p ? { ...p, spentUsd: r.meta.spentUsd! } : p));
      return { text: r.text, meta: { turnId: r.meta.turnId, model: r.meta.model, costUsd: r.meta.costUsd, costBasis: r.meta.costBasis, fallbackFrom: r.meta.fallbackFrom } };
    }
    if (!model) throw new ApiError("לא נמצא מודל זמין בשרת");
    return { text: await debateTurn({ system, user, model, personaId: persona, turnIndex }, onDelta, signal) };
  };
  const ready = !!model || !!router;
  // A reopened debate whose budget is used up (or unknown) must never fall back silently to the old path: ask for a new budget.
  const needsBudget = () => !!router && !!autosave.savedId && !debateRef.current;

  // reopen a saved debate from ?d= (history, a refresh in the middle, a shared tab)
  useEffect(() => {
    if (!savedParam || savedParam === autosave.savedId) return;
    savedLoadRef.current = true;
    let alive = true;
    savedGet(savedParam).then((sd) => {
      if (!alive || busyRef.current) return;
      setDilemma(sd.dilemma); setIntensity(sd.intensity);
      const extra = autosave.attach(sd.id, sd.version, sd.lines.length);
      const ls = (extra ? extra.lines : sd.lines) as DebateLine[];
      commit(ls); setStep(extra ? extra.step : sd.step);
      lastSnapRef.current = JSON.stringify({ l: ls, s: extra ? extra.step : sd.step });
      const last = sd.budgets.at(-1);
      debateRef.current = last && last.remainingUsd > 0 ? { id: last.id, used: true } : null;
      if (last) setPlan({ personas: {}, estimatedDebateUsd: 0, budgetUsd: last.budgetUsd, spentUsd: last.spentUsd });
      setSavedInfo({ updatedAt: sd.updatedAt, budgets: sd.budgets, costUsd: sd.costUsd });
    }).catch((e) => {
      toast.error(e instanceof ApiError ? e.message : "הדיון השמור לא נטען");
      void navigate({ to: "/war-room", search: {}, replace: true });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedParam]);

  // autosave: every completed reply, step and stop (never the reply that is still being written)
  useEffect(() => {
    if (!autosave.savedId && autosave.state === "off") return;
    const snap = JSON.stringify({ l: lines, s: step });
    if (snap === lastSnapRef.current && !running) return;
    lastSnapRef.current = snap;
    autosave.schedule({ lines, step, status: running ? "running" : step >= SCHEDULE.length ? "done" : "stopped", budgetId: debateRef.current?.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, step, running]);

  const budgetLockRef = useRef(false); // synchronous: a double tap opens one budget, never two
  const continueWithNewBudget = async () => {
    const id = autosave.savedId; if (!id || budgetLockRef.current) return;
    budgetLockRef.current = true; setBudgetBusy(true);
    try {
      const r = await savedContinue(id);
      debateRef.current = { id: r.debateId, used: true }; setPlan(r);
      setSavedInfo({ updatedAt: r.saved.updatedAt, budgets: r.saved.budgets, costUsd: r.saved.costUsd });
      setAskBudget(false); toast.success("נפתח תקציב חדש של $0.10");
      if (step < SCHEDULE.length) void runFrom(step, linesRef.current, dilemma.trim());
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "פתיחת התקציב נכשלה"); }
    finally { budgetLockRef.current = false; setBudgetBusy(false); }
  };

  const runFrom = async (from: number, base: DebateLine[], text: string) => {
    if (!ready) { toast.error("לא נמצא מודל זמין בשרת"); return; }
    if (needsBudget()) { setAskBudget(true); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setRunning(true);
    let acc = base;
    // Reading of the previous reply runs while the next reply is being written, so there is no silent gap.
    // A stopped reading never resolves, so every wait also ends when the debate is aborted.
    const aborted = new Promise<void>((r) => ctrl.signal.addEventListener("abort", () => r(), { once: true }));
    let reader: Promise<void> = Promise.resolve();
    try {
      for (let i = from; i < SCHEDULE.length; i++) {
        const { persona, round } = SCHEDULE[i]!;
        setStep(i);
        setLive({ persona, text: "" });
        const turnIndex = SCHEDULE.slice(0, i).filter((s) => s.persona === persona).length;
        const out = await callModel(persona, round, systemPrompt(personaById(persona), intensity, round), transcriptPrompt(text, acc), turnIndex,
          (t) => setLive({ persona, text: t }), ctrl.signal);
        if (ctrl.signal.aborted) return;
        await Promise.race([reader, aborted]); // the previous speaker finishes before this reply appears
        if (ctrl.signal.aborted) return;
        acc = [...acc, { persona, round, text: out.text, ...(out.meta ? { meta: out.meta } : {}) }];
        commit(acc); setLive(null); setStep(i + 1);
        if (voiceRef.current) reader = read(acc[acc.length - 1]!, acc.length - 1);
      }
      await Promise.race([reader, aborted]);
    } catch (e) {
      if (!ctrl.signal.aborted) {
        if (e instanceof ConsultError) routerError(e, SCHEDULE[Math.min(linesRef.current.length, SCHEDULE.length - 1)]?.persona ?? "strategist");
        else toast.error(e instanceof ApiError ? e.message : "הדיון נעצר בגלל שגיאה");
      }
    } finally {
      busyRef.current = false;
      setLive(null); setRunning(false); setReading(null); setReadingIdx(null);
    }
  };

  const start = async () => {
    const t = dilemma.trim();
    if (!t) { toast.error("כתוב דילמה קודם"); return; }
    if (voice) unlock();
    // a new debate gets a fresh budget; the plan shown before the start is reused only if nothing was spent on it
    savedLoadRef.current = false;
    if (router && (!debateRef.current || debateRef.current.used) && !(await openDebate(locks))) return;
    commit([]); setStep(0); lastSnapRef.current = ""; setSavedInfo(null);
    // save the debate on the server from its first moment; never blocks or delays the debate itself
    void autosave.begin({ dilemma: t, intensity, budgetId: debateRef.current?.id }).then((id) => {
      if (id) void navigate({ to: "/war-room", search: { d: id }, replace: true });
    });
    void runFrom(0, [], t);
  };
  // One question to one persona: a single model call with the whole debate as context.
  const ask = async () => {
    const q = question.trim(); const who = askTo;
    if (!q || !who || !ready || busyRef.current) return;
    if (needsBudget()) { setAskBudget(true); return; }
    busyRef.current = true;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    if (voiceRef.current) unlock();
    const p = personaById(who);
    const before = linesRef.current;
    const withQ = [...before, { persona: "ceo" as const, round: 4, text: `שאלה ל${p.name}: ${q}` }];
    let answered = false;
    commit(withQ); setQuestion(""); setRunning(true); setLive({ persona: who, text: "" });
    try {
      const out = await callModel(who, 4, followUpPrompt(p, intensity), transcriptPrompt(dilemma.trim(), withQ), 9,
        (t) => setLive({ persona: who, text: t }), ctrl.signal);
      if (ctrl.signal.aborted) return;
      const next = [...withQ, { persona: who, round: 4, text: out.text, ...(out.meta ? { meta: out.meta } : {}) }];
      commit(next); setLive(null); answered = true;
      if (voiceRef.current) {
        const aborted = new Promise<void>((r) => ctrl.signal.addEventListener("abort", () => r(), { once: true }));
        await Promise.race([read(next[next.length - 1]!, next.length - 1), aborted]);
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        if (e instanceof ConsultError) routerError(e, who); else toast.error(e instanceof ApiError ? e.message : "השאלה לא נענתה בגלל שגיאה");
      }
    } finally {
      // No answer (error or stop): take the question back out of the debate and return it to the box, so a retry never duplicates it.
      if (!answered) { commit(before); setQuestion(q); }
      busyRef.current = false; setLive(null); setRunning(false);
    }
  };
  const halt = () => { abortRef.current?.abort(); stop(); setRunning(false); setLive(null); setReading(null); setReadingIdx(null); };
  const intervene = () => {
    const t = note.trim(); if (!t) return;
    halt();
    const next = [...linesRef.current, { persona: "ceo" as const, round: SCHEDULE[step]?.round ?? 3, text: t }];
    commit(next); setNote("");
    // Re-open the crossfire so the team reacts to the new input, then a fresh verdict.
    const resume = Math.min(step, 3);
    if (voice) unlock();
    void runFrom(resume, next, dilemma.trim());
  };

  const done = step >= SCHEDULE.length && !running;
  const speaking = reading ?? live?.persona ?? (running ? SCHEDULE[step]?.persona : undefined);
  const verdict = done ? lines.filter((l) => l.persona === "strategist" && l.round === 3).at(-1) : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="חדר התייעצות" actions={<>
        <Link to="/consult-history" className="flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm hover:bg-accent" aria-label="היסטוריית דיונים">
          <History className="size-4" /> היסטוריה
        </Link>
        {router && (
          <Link to="/consult-monitor" className="flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm hover:bg-accent" aria-label="ניטור מנהל המודלים">
            <Activity className="size-4" /> ניטור
          </Link>)}
      </>} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 p-4 md:p-6">
          <div className="grid grid-cols-3 gap-2 md:gap-4">
            {PERSONAS.map((p) => {
              const c = COLORS[p.color]!; const on = speaking === p.id;
              return (
                <div key={p.id} aria-current={on ? "true" : undefined} className={cn("flex flex-col items-center gap-1 rounded-2xl border border-border p-3 text-center transition duration-300", c.bg, on ? `scale-[1.03] ring-2 ${c.ring} shadow-lg` : running && "opacity-60")}>
                  <div className={cn("grid size-12 place-items-center rounded-full bg-background text-lg font-bold", c.text, on && "animate-pulse")}>{p.name[0]}</div>
                  <div className="text-sm font-bold">{p.name}</div>
                  <div className="text-xs text-muted-foreground">{p.role}</div>
                  <div className={cn("flex h-4 items-end gap-0.5", !(on && reading === p.id) && "invisible")} aria-hidden>
                    {[0, 1, 2, 3].map((b) => <span key={b} className={cn("w-1 origin-bottom rounded-full bg-current", c.text, "animate-[wr-eq_0.9s_ease-in-out_infinite]")} style={{ animationDelay: `${b * 0.15}s`, height: "100%" }} />)}
                  </div>
                </div>
              );
            })}
          </div>

          {lines.length === 0 && !running && (
            <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
              <label htmlFor="dilemma" className="font-bold">מה הדילמה?</label>
              <textarea id="dilemma" value={dilemma} onChange={(e) => setDilemma(e.target.value)} rows={3}
                placeholder="למשל: האם להשיק מודל חינמי או מנוי שנתי יקר בלבד?"
                className="w-full resize-none rounded-xl border border-border bg-background p-3 text-base" />
              <div className="flex flex-wrap gap-2">
                {(["calm", "heated"] as const).map((k) => (
                  <button key={k} type="button" onClick={() => setIntensity(k)}
                    className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", intensity === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent")}>
                    {k === "calm" ? "דיון מתון" : "עימות לוהט 🔥"}
                  </button>
                ))}
                <button type="button" onClick={() => setVoice((v) => !v)} aria-pressed={voice}
                  className={cn("flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm", voice ? "border-primary text-primary" : "border-border")}>
                  {voice ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} הקראה קולית
                </button>
              </div>
              {router && plan && <PlanCard plan={plan} router={router} locks={locks} onLock={changeLock} disabled={running} />}
              <button type="button" onClick={() => void start()} disabled={!ready}
                className="flex h-12 items-center justify-center gap-2 rounded-xl bg-primary font-bold text-primary-foreground disabled:opacity-50">
                <Play className="size-4" /> התחל דיון
              </button>
            </section>
          )}

          {(lines.length > 0 || running) && (
            <section className="flex flex-col gap-3">
              <p className="rounded-xl bg-muted p-3 text-sm"><b>הדילמה:</b> {dilemma}</p>
              <SaveBadge state={autosave.state} onRetry={autosave.retry} updatedAt={savedInfo?.updatedAt} />
              {router && plan && <BudgetBar plan={plan} />}
              {[...lines, ...(live ? [{ persona: live.persona, text: reading ? "" : live.text, round: SCHEDULE[step]?.round ?? 1 }] : [])].map((l, i, arr) => {
                const header = i === 0 || arr[i - 1]!.round !== l.round;
                return (
                  <div key={i} id={`wr-line-${i}`}>
                    {header && l.persona !== "ceo" && <div className="my-2 text-center text-xs font-bold text-muted-foreground">— סיבוב {l.round}: {ROUND_LABELS[l.round]} —</div>}
                    <Bubble line={l} active={i === readingIdx} models={router?.models} />
                  </div>
                );
              })}
              <div ref={endRef} />
            </section>
          )}

          {verdict && (
            <section className="flex flex-col gap-3 rounded-2xl border-2 border-sky-500 bg-card p-4">
              <h2 className="text-lg font-bold">פרוטוקול החלטה</h2>
              <div className="prose prose-sm max-w-none dark:prose-invert"><ReactMarkdown remarkPlugins={[remarkGfm]}>{verdict.text}</ReactMarkdown></div>
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <h3 className="text-sm font-bold">השוואת עמדות</h3>
                {positionsTable(lines).map((r) => {
                  const p = personaById(r.persona); const c = COLORS[p.color]!;
                  return (
                    <div key={r.persona} className={cn("rounded-xl p-3 text-sm", c.bg)}>
                      <div className={cn("mb-1 text-xs font-bold", c.text)}>{p.name} · {p.role}</div>
                      <p><span className="text-muted-foreground">פתח: </span>{r.opening}</p>
                      {r.latest && <p className="mt-1"><span className="text-muted-foreground">{r.persona === "strategist" ? "הכריעה: " : "בסוף: "}</span>{r.latest}</p>}
                    </div>
                  );
                })}
                <p className="text-xs text-muted-foreground">מתוך דברי הדמויות עצמן, בלי סיכום נוסף של מודל.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => navigator.clipboard.writeText(briefToText(dilemma, lines)).then(() => toast.success("הפרוטוקול הועתק"))}
                  className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm"><Copy className="size-4" /> העתק פרוטוקול</button>
                <button type="button" disabled={running} onClick={() => { if (voiceRef.current) unlock(); void runFrom(EXTRA_ROUND_FROM, linesRef.current, dilemma.trim()); }}
                  className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm disabled:opacity-50"><Repeat className="size-4" /> סבב תגובות נוסף</button>
                <button type="button" onClick={() => { commit([]); setStep(0); autosave.reset(); setSavedInfo(null); lastSnapRef.current = ""; debateRef.current = null; savedLoadRef.current = false; if (router) void openDebate(locks); void navigate({ to: "/war-room", search: {}, replace: true }); }} className="min-h-11 rounded-xl border border-border px-4 text-sm">דיון חדש</button>
              </div>
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <div className="flex items-center gap-2 text-sm font-bold"><MessageCircleQuestion className="size-4" /> שאלת המשך לדמות</div>
                <div className="flex gap-2" role="radiogroup" aria-label="למי לשאול">
                  {PERSONAS.map((p) => {
                    const c = COLORS[p.color]!; const sel = askTo === p.id;
                    return <button key={p.id} type="button" role="radio" aria-checked={sel} onClick={() => setAskTo(p.id)}
                      className={cn("min-h-11 flex-1 rounded-xl border px-2 text-sm font-medium", c.bg, sel ? `border-transparent ring-2 ${c.ring}` : "border-border")}>{p.name}</button>;
                  })}
                </div>
                {askTo && (
                  <div className="flex items-center gap-2">
                    <input value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void ask()}
                      placeholder={`מה לשאול את ${personaById(askTo).name}?`} aria-label="שאלת המשך"
                      className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base" />
                    <button type="button" onClick={() => void ask()} disabled={!question.trim() || running} aria-label="שלח שאלה"
                      className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"><Send className="size-4" /></button>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      {(running || (lines.length > 0 && !done)) && (
        <div className="shrink-0 border-t border-border bg-background p-3">
          <div className="mx-auto flex max-w-3xl items-center gap-2">
            <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && intervene()}
              placeholder="התערבות המנכ״ל: זרוק נתון חדש…" aria-label="התערבות"
              className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base" />
            <button type="button" onClick={intervene} disabled={!note.trim()} aria-label="שלח התערבות" className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"><Send className="size-4" /></button>
            {running
              ? <button type="button" onClick={halt} aria-label="עצור דיון" className="grid size-11 shrink-0 place-items-center rounded-xl border border-border"><Square className="size-4" /></button>
              : <button type="button" onClick={() => runFrom(step, linesRef.current, dilemma.trim())} aria-label="המשך דיון" className="grid size-11 shrink-0 place-items-center rounded-xl border border-border"><Play className="size-4" /></button>}
            {reading && <button type="button" onClick={skipReading} aria-label="דלג על ההקראה" className="grid size-11 shrink-0 place-items-center rounded-xl border border-border"><SkipForward className="size-4" /></button>}
            <button type="button" onClick={toggleVoiceLive} aria-pressed={voice} aria-label={voice ? "השתק הקראה" : "הפעל הקראה"} className="grid size-11 shrink-0 place-items-center rounded-xl border border-border">{voice ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}</button>
            {running && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />}
          </div>
        </div>
      )}
      <NewBudgetDialog open={askBudget} onOpenChange={(o) => { if (!budgetBusy) setAskBudget(o); }} busy={budgetBusy} onConfirm={() => void continueWithNewBudget()}
        info={savedInfo} remainingReplies={Math.max(1, SCHEDULE.length - step)} />
    </div>
  );
}

function Bubble({ line, active, models }: { line: DebateLine; active?: boolean; models?: ConsultStatus["models"] | undefined }) {
  if (line.persona === "ceo") return <div className="mr-auto max-w-[85%] rounded-2xl bg-primary p-3 text-sm text-primary-foreground"><b>המנכ״ל:</b> {line.text}</div>;
  const p = personaById(line.persona); const c = COLORS[p.color]!;
  return (
    <div className={cn("max-w-[92%] rounded-2xl p-3 text-sm transition", c.bg, active && `ring-2 ${c.ring}`)}>
      <div className={cn("mb-1 flex items-center gap-1.5 text-xs font-bold", c.text)}>{p.name} · {p.role}{active && <Volume2 className="size-3.5" aria-label="מוקרא עכשיו" />}</div>
      {line.text
        ? <div className="prose prose-sm max-w-none dark:prose-invert"><ReactMarkdown remarkPlugins={[remarkGfm]}>{line.text}</ReactMarkdown></div>
        : <div className="flex h-5 items-center gap-1" aria-label={`${p.name} מכין תשובה`}>{[0, 1, 2].map((d) => <span key={d} className={cn("size-1.5 animate-bounce rounded-full bg-current", c.text)} style={{ animationDelay: `${d * 0.15}s` }} />)}</div>}
      {line.meta?.model && <TurnMeta meta={line.meta} models={models} />}
    </div>
  );
}

const usd = (v: number | null | undefined) => (typeof v === "number" ? `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}` : "—");
const ROLE_HE: Record<string, string> = { opening: "פתיחה", critique: "עימות", verdict: "פסיקה", followup: "שאלות המשך", expert: "מומחה" };
const labelOf = (id: string | undefined, models?: ConsultStatus["models"]) => models?.find((m) => m.id === id)?.label ?? id ?? "";

/** Which model each persona gets, why, and what it is expected to cost. Locks are per persona; the server enforces the budget. */
function PlanCard({ plan, router, locks, onLock, disabled }: {
  plan: ConsultPlan; router: ConsultStatus; locks: Partial<Record<PersonaId, string>>; onLock: (p: PersonaId, m: string | null) => void; disabled?: boolean;
}) {
  const priced = router.models.filter((m) => m.priceVerified);
  return (
    <details className="rounded-xl border border-border bg-background p-3 text-sm" open>
      <summary className="flex cursor-pointer items-center gap-2 font-bold">
        <Cpu className="size-4" /> מנהל המודלים
        <span className="mr-auto text-xs font-normal text-muted-foreground">צפי {usd(plan.estimatedDebateUsd)} מתוך {usd(plan.budgetUsd)}</span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        {PERSONAS.map((p) => {
          const row = plan.personas[p.id]; const c = COLORS[p.color]!;
          return (
            <div key={p.id} className="flex flex-col gap-1.5 border-t border-border pt-2 first:border-t-0 first:pt-0">
              <div className="flex items-center gap-2">
                <b className={c.text}>{p.name}</b>
                {row?.locked && <Lock className="size-3.5 text-muted-foreground" aria-label="נעול" />}
                <select aria-label={`מודל ל${p.name}`} disabled={disabled} value={locks[p.id] ?? ""}
                  onChange={(e) => onLock(p.id, e.target.value || null)}
                  className="mr-auto h-9 max-w-[60%] rounded-lg border border-border bg-background px-2 text-xs">
                  <option value="">אוטומטי (מומלץ)</option>
                  {priced.map((m) => <option key={m.id} value={m.id}>🔒 {m.label}{m.usdPer1M ? ` · $${m.usdPer1M[0]}/$${m.usdPer1M[1]}` : ""}</option>)}
                </select>
              </div>
              {Object.entries(row?.roles ?? {}).map(([role, pick]) => (
                <div key={role} className="text-xs text-muted-foreground">
                  {pick ? <>
                    <span className="font-medium text-foreground">{ROLE_HE[role]}: {pick.label}</span> · {usd(pick.estUsd)}
                    {pick.qualityBasis && <span className="mx-1 rounded bg-muted px-1">{pick.qualityBasis === "measured" ? `נמדד (${pick.rated})` : "דירוג ראשוני"}</span>}
                    <div>{pick.reason}</div>
                  </> : <span>{ROLE_HE[role]}: אין מודל עם מחיר מאומת כרגע</span>}
                </div>
              ))}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">התקציב נאכף בשרת. מודל נעול לא יוחלף בלי אישורך.</p>
      </div>
    </details>
  );
}

function BudgetBar({ plan }: { plan: ConsultPlan }) {
  const pct = Math.min(100, Math.round((plan.spentUsd / Math.max(plan.budgetUsd, 1e-9)) * 100));
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-label="תקציב הדיון">
      <Cpu className="size-3.5" /> {usd(plan.spentUsd)} מתוך {usd(plan.budgetUsd)}
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><div className={cn("h-full", pct > 85 ? "bg-rose-500" : "bg-primary")} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function TurnMeta({ meta, models }: { meta: NonNullable<DebateLine["meta"]>; models?: ConsultStatus["models"] | undefined }) {
  const [rated, setRated] = useState<1 | -1 | null>(null);
  const sentRef = useRef(false); // synchronous: two taps in the same frame send one rating
  const rate = (v: 1 | -1) => {
    if (!meta.turnId || sentRef.current) return;
    sentRef.current = true; setRated(v);
    consultFeedback(meta.turnId, v).catch(() => { sentRef.current = false; setRated(null); toast.error("הדירוג לא נשמר"); });
  };
  return (
    <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
      <span>{labelOf(meta.model, models)} · {meta.costBasis === "worst_case" ? "≤" : ""}{usd(meta.costUsd)}{meta.fallbackFrom ? ` · גיבוי במקום ${labelOf(meta.fallbackFrom, models)}` : ""}</span>
      {meta.turnId && (
        <span className="mr-auto flex gap-1">
          <button type="button" onClick={() => rate(1)} disabled={!!rated} aria-label="תשובה טובה" aria-pressed={rated === 1}
            className={cn("grid size-7 place-items-center rounded-md", rated === 1 ? "text-primary" : "hover:bg-accent")}><ThumbsUp className="size-3.5" /></button>
          <button type="button" onClick={() => rate(-1)} disabled={!!rated} aria-label="תשובה חלשה" aria-pressed={rated === -1}
            className={cn("grid size-7 place-items-center rounded-md", rated === -1 ? "text-rose-600" : "hover:bg-accent")}><ThumbsDown className="size-3.5" /></button>
        </span>
      )}
    </div>
  );
}

const SAVE_TEXT: Record<SaveState, string> = {
  off: "", saving: "שומר…", saved: "נשמר", pending: "ממתין לשמירה…", offline: "אין חיבור: יישמר כשהחיבור יחזור",
  conflict: "הדיון עודכן בחלון או במכשיר אחר. השמירה כאן נעצרה כדי לא לדרוס אותו.", error: "השמירה נכשלה.",
};
function SaveBadge({ state, onRetry, updatedAt }: { state: SaveState; onRetry: () => void; updatedAt?: number | undefined }) {
  if (state === "off") return null;
  const bad = state === "conflict" || state === "error" || state === "offline";
  return (
    <div className={cn("flex flex-wrap items-center gap-2 text-xs", bad ? "text-rose-600" : "text-muted-foreground")} role="status" aria-live="polite">
      <span>{state === "saved" ? "✓ " : ""}{SAVE_TEXT[state]}{state === "saved" && updatedAt ? ` · נפתח מהשמירה מ-${new Date(updatedAt).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}` : ""}</span>
      {state === "error" && <button type="button" onClick={onRetry} className="min-h-9 rounded-lg border border-border px-2 text-foreground">נסה שוב</button>}
      {state === "conflict" && <button type="button" onClick={() => window.location.reload()} className="min-h-9 rounded-lg border border-border px-2 text-foreground">טען את הגרסה העדכנית</button>}
    </div>
  );
}

/** Explicit approval of a NEW $0.10 budget for a saved debate: shows what is left and what the rest is expected to cost first. */
function NewBudgetDialog({ open, onOpenChange, onConfirm, busy, info, remainingReplies }: {
  open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void; busy: boolean;
  info: { budgets: SavedBudget[]; costUsd: number } | null; remainingReplies: number;
}) {
  const last = info?.budgets.at(-1);
  // conservative estimate from the measured live costs: about $0.005 per reply and $0.023 for Ronit's verdict (the last reply)
  const est = Math.min(0.1, Math.max(0, remainingReplies - 1) * 0.005 + 0.023);
  const money = (v: number) => `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}`;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent dir="rtl">
        <AlertDialogHeader>
          <AlertDialogTitle>להמשיך עם תקציב חדש?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-1 text-right text-sm">
              <span>נותר בתקציב הנוכחי: <b dir="ltr">{last ? money(last.remainingUsd) : "$0"}</b>{last ? ` מתוך ${money(last.budgetUsd)}` : ""}</span>
              <span>עלות משוערת להמשך הדיון: <b dir="ltr">~{money(est)}</b> (הערכה)</span>
              <span>ייפתח תקציב חדש של <b dir="ltr">$0.10</b>. השרת לא יאפשר לעבור אותו.</span>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} className="min-h-11">ביטול</AlertDialogCancel>
          <AlertDialogAction disabled={busy} className="min-h-11" onClick={(e) => { e.preventDefault(); onConfirm(); }}>{busy ? "פותח…" : "פתח תקציב והמשך"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
