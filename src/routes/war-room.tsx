import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Copy, Loader2, MessageCircleQuestion, Play, Repeat, Send, SkipForward, Square, Volume2, VolumeX } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import { ApiError, debateTurn, getModels } from "@/lib/api";
import { useServerSpeech } from "@/hooks/use-server-speech";
import {
  EXTRA_ROUND_FROM, PERSONAS, ROUND_LABELS, SCHEDULE, briefToText, followUpPrompt, personaById, positionsTable, speechForLine, systemPrompt, transcriptPrompt,
  type DebateLine, type Intensity, type PersonaId,
} from "@/lib/warRoom";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/war-room")({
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
    return () => { abortRef.current?.abort(); stop(); };
  }, [stop]);
  useEffect(() => {
    if (readingIdx !== null) document.getElementById(`wr-line-${readingIdx}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    else endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines, live, readingIdx]);

  const commit = (next: DebateLine[]) => { linesRef.current = next; setLines(next); };

  const runFrom = async (from: number, base: DebateLine[], text: string) => {
    if (!model) { toast.error("לא נמצא מודל זמין בשרת"); return; }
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
        const out = await debateTurn(
          { system: systemPrompt(personaById(persona), intensity, round), user: transcriptPrompt(text, acc), model, personaId: persona, turnIndex },
          (t) => setLive({ persona, text: t }), ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        await Promise.race([reader, aborted]); // the previous speaker finishes before this reply appears
        if (ctrl.signal.aborted) return;
        acc = [...acc, { persona, round, text: out }];
        commit(acc); setLive(null); setStep(i + 1);
        if (voiceRef.current) reader = read(acc[acc.length - 1]!, acc.length - 1);
      }
      await Promise.race([reader, aborted]);
    } catch (e) {
      if (!ctrl.signal.aborted) toast.error(e instanceof ApiError ? e.message : "הדיון נעצר בגלל שגיאה");
    } finally {
      busyRef.current = false;
      setLive(null); setRunning(false); setReading(null); setReadingIdx(null);
    }
  };

  const start = () => {
    const t = dilemma.trim();
    if (!t) { toast.error("כתוב דילמה קודם"); return; }
    if (voice) unlock();
    commit([]); setStep(0); void runFrom(0, [], t);
  };
  // One question to one persona: a single model call with the whole debate as context.
  const ask = async () => {
    const q = question.trim(); const who = askTo;
    if (!q || !who || !model || busyRef.current) return;
    busyRef.current = true;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    if (voiceRef.current) unlock();
    const p = personaById(who);
    const before = linesRef.current;
    const withQ = [...before, { persona: "ceo" as const, round: 4, text: `שאלה ל${p.name}: ${q}` }];
    let answered = false;
    commit(withQ); setQuestion(""); setRunning(true); setLive({ persona: who, text: "" });
    try {
      const out = await debateTurn({ system: followUpPrompt(p, intensity), user: transcriptPrompt(dilemma.trim(), withQ), model, personaId: who, turnIndex: 9 },
        (t) => setLive({ persona: who, text: t }), ctrl.signal);
      if (ctrl.signal.aborted) return;
      const next = [...withQ, { persona: who, round: 4, text: out }];
      commit(next); setLive(null); answered = true;
      if (voiceRef.current) {
        const aborted = new Promise<void>((r) => ctrl.signal.addEventListener("abort", () => r(), { once: true }));
        await Promise.race([read(next[next.length - 1]!, next.length - 1), aborted]);
      }
    } catch (e) {
      if (!ctrl.signal.aborted) toast.error(e instanceof ApiError ? e.message : "השאלה לא נענתה בגלל שגיאה");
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
      <PageHeader title="חדר התייעצות" />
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
              <button type="button" onClick={start} disabled={!model}
                className="flex h-12 items-center justify-center gap-2 rounded-xl bg-primary font-bold text-primary-foreground disabled:opacity-50">
                <Play className="size-4" /> התחל דיון
              </button>
            </section>
          )}

          {(lines.length > 0 || running) && (
            <section className="flex flex-col gap-3">
              <p className="rounded-xl bg-muted p-3 text-sm"><b>הדילמה:</b> {dilemma}</p>
              {[...lines, ...(live ? [{ persona: live.persona, text: reading ? "" : live.text, round: SCHEDULE[step]?.round ?? 1 }] : [])].map((l, i, arr) => {
                const header = i === 0 || arr[i - 1]!.round !== l.round;
                return (
                  <div key={i} id={`wr-line-${i}`}>
                    {header && l.persona !== "ceo" && <div className="my-2 text-center text-xs font-bold text-muted-foreground">— סיבוב {l.round}: {ROUND_LABELS[l.round]} —</div>}
                    <Bubble line={l} active={i === readingIdx} />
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
                <button type="button" onClick={() => { commit([]); setStep(0); }} className="min-h-11 rounded-xl border border-border px-4 text-sm">דיון חדש</button>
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
    </div>
  );
}

function Bubble({ line, active }: { line: DebateLine; active?: boolean }) {
  if (line.persona === "ceo") return <div className="mr-auto max-w-[85%] rounded-2xl bg-primary p-3 text-sm text-primary-foreground"><b>המנכ״ל:</b> {line.text}</div>;
  const p = personaById(line.persona); const c = COLORS[p.color]!;
  return (
    <div className={cn("max-w-[92%] rounded-2xl p-3 text-sm transition", c.bg, active && `ring-2 ${c.ring}`)}>
      <div className={cn("mb-1 flex items-center gap-1.5 text-xs font-bold", c.text)}>{p.name} · {p.role}{active && <Volume2 className="size-3.5" aria-label="מוקרא עכשיו" />}</div>
      {line.text
        ? <div className="prose prose-sm max-w-none dark:prose-invert"><ReactMarkdown remarkPlugins={[remarkGfm]}>{line.text}</ReactMarkdown></div>
        : <div className="flex h-5 items-center gap-1" aria-label={`${p.name} מכין תשובה`}>{[0, 1, 2].map((d) => <span key={d} className={cn("size-1.5 animate-bounce rounded-full bg-current", c.text)} style={{ animationDelay: `${d * 0.15}s` }} />)}</div>}
    </div>
  );
}
