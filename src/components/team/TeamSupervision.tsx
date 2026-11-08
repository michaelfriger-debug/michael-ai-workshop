import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronDown, Loader2, ShieldAlert, X } from "lucide-react";
import {
  chatTeamBot, decideTeamApproval, getTeamApprovals, getTeamRuns, getTeamUsage, patchTeamBot,
  type TApproval, type TBot, type TRunPause, type TUsage,
} from "@/lib/api";
import { cn } from "@/lib/utils";

// ---------- supervision API (self-contained: same-origin /api/team, read-only except the owner-approved stop) ----------
export interface TSvTask {
  id: string; parentId: string | null; botId: string; bot: string; title: string; status: string;
  ageSec: number; idleSec: number; stuck: boolean;
  actions: { executed: number; failed: number; uncertain: number; blocked: number; other: number };
  costUsd: number; evidence: number; result: string; failureClass: string | null;
}
export interface TSvSuggestion { task?: string; bot?: string; kind: string; advice: string }
export interface TSupervision {
  version: number;
  run: { id: string; gid: string | null; status: string; ended: boolean; waiting: boolean; goal: string; costUsd: number; startedAt: number; endedAt: number | null; error: string | null };
  tasks: TSvTask[];
  workers: { botId: string; bot: string; status: string; step: string | null; idleSec: number }[];
  summary: Record<string, number | Record<string, number>>;
  stuckAfterSec: number;
  suggestions?: TSvSuggestion[];
}
export interface TReport {
  version: number;
  verdict: "verified" | "unverified" | "partial" | "uncertain" | "in_progress";
  totals: { tasks: number; done: number; notCompleted: number; running: number; evidence: number; costUsd: number };
  tasks: { id: string; bot: string; title: string; status: string; failureClass: string | null; claim: string; costUsd: number; evidenceCount: number; evidence: { kind: string; ref: string; note: string; sha: string; at: number }[] }[];
  flags: { task?: string; bot?: string; flag: string; count?: number }[];
}
async function call<T>(url: string, body?: unknown): Promise<T> {
  const init: RequestInit = body === undefined ? { credentials: "include" } : { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const r = await fetch(url, init);
  let data: unknown = null;
  try { data = await r.json(); } catch { /* empty body */ }
  if (!r.ok) {
    const m = data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : `HTTP ${r.status}`;
    throw new Error(m);
  }
  return data as T;
}
const e1 = encodeURIComponent;
const getSupervision = (gid: string, run: string) => call<TSupervision>(`/api/team/supervision/${e1(gid)}/${e1(run)}`);
const getRunReport = (gid: string, run: string) => call<TReport>(`/api/team/report/${e1(gid)}/${e1(run)}`);
const requestIntervene = (gid: string, run: string, task: string) => call<{ ok: boolean; approvalId?: string; existing?: boolean }>(`/api/team/intervene/${e1(gid)}/${e1(run)}`, { task });
const applyIntervene = (gid: string, run: string, approval: string) => call<{ ok: boolean; applied: boolean; reason?: string }>(`/api/team/intervene/${e1(gid)}/${e1(run)}/apply`, { approval });

const FAIL_HE: Record<string, string> = {
  shutdown: "אתחול שרת", budget: "חסימת תקציב", rate_limit: "מגבלת קצב אצל הספק", provider_error: "שגיאת ספק", context_exceeded: "חריגה מחלון ההקשר",
  client_error: "הבקשה נדחתה", network: "תקלת רשת", tool_rejected: "כלי דחה קלט", tool_unavailable: "כלי לא זמין", permission: "אין הרשאה",
  loop_blocked: "נעצר בגלל חזרתיות", busy: "העובד תפוס", unknown: "כשל לא מסווג", run_error: "שגיאת ריצה",
};
const TASK_HE: Record<string, string> = { running: "רץ", done: "הושלם", failed: "נכשל", stopped: "נעצר", incomplete: "לא הושלם", interrupted: "הופסק" };
const TASK_CLS: Record<string, string> = { running: "text-amber-500", done: "text-emerald-500", failed: "text-destructive", stopped: "text-muted-foreground", incomplete: "text-orange-500", interrupted: "text-orange-500" };
const CLAIM_HE: Record<string, string> = { supported: "מגובה בראיות", unsupported: "הושלם בלי ראיות", no_tools_needed: "ללא כלים", failed: "נכשל", in_progress: "בתהליך", not_completed: "לא הושלם" };
const VERDICT_HE: Record<string, string> = { verified: "מאומת", unverified: "לא מאומת", partial: "חלקי", uncertain: "לא ודאי", in_progress: "בתהליך" };
const VERDICT_CLS: Record<string, string> = { verified: "bg-emerald-500/15 text-emerald-500", unverified: "bg-amber-500/15 text-amber-500", partial: "bg-orange-500/15 text-orange-500", uncertain: "bg-destructive/15 text-destructive", in_progress: "bg-muted text-muted-foreground" };
const RUN_HE: Record<string, string> = { running: "רץ עכשיו", waiting_approval: "ממתין לאישור", done: "הסתיים", stopped: "נעצר", error: "שגיאה", queued: "בתור", paused: "מושהה" };
const DOTS = ["#6d5efc", "#14b8a6", "#f59e0b", "#ec4899", "#3b82f6", "#22c55e"];
const fld = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring";
const usd = (n: number) => `$${n < 1 ? n.toFixed(3) : n.toFixed(2)}`;
const mins = (s: number) => (s >= 120 ? `${Math.round(s / 60)} דק׳` : `${s} שנ׳`);

/** Polls `fn`; a slow older response can never overwrite a newer one. */
export function usePoll<T>(fn: () => Promise<T>, ms: number, key: string): { data: T | null; error: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try { const v = await fnRef.current(); if (mine === seq.current) { setData(v); setError(false); } }
    catch { if (mine === seq.current) setError(true); }
  }, []);
  useEffect(() => {
    setData(null);
    void load();
    const t = setInterval(() => void load(), ms);
    return () => { seq.current++; clearInterval(t); };
  }, [key, ms, load]);
  return { data, error, reload: () => void load() };
}

function Chip({ children, cls }: { children: ReactNode; cls?: string | undefined }) {
  return <span className={cn("rounded-full bg-muted px-2 py-0.5 text-[11px]", cls)}>{children}</span>;
}

// ---------- board ----------
function Board({ gid, runId, live, onChanged }: { gid: string; runId: string; live: boolean; onChanged: () => void }) {
  const sv = usePoll<TSupervision>(() => getSupervision(gid, runId), live ? 3000 : 12000, `sv:${gid}:${runId}`);
  const rp = usePoll<TReport>(() => getRunReport(gid, runId), live ? 5000 : 15000, `rp:${gid}:${runId}`);
  const [open, setOpen] = useState<string | null>(null);
  const [busyT, setBusyT] = useState("");
  const s = sv.data;
  if (!s) return <div className="flex justify-center p-8">{sv.error ? <span className="text-sm text-muted-foreground">אין נתוני פיקוח לריצה הזו</span> : <Loader2 className="size-5 animate-spin text-muted-foreground" />}</div>;
  const n = (k: string) => Number(s.summary[k] ?? 0);
  const rt = new Map((rp.data?.tasks ?? []).map((t) => [t.id, t]));
  const adv = (id: string) => (s.suggestions ?? []).filter((x) => x.task === id);
  const ask = async (taskId: string) => {
    if (busyT) return;
    setBusyT(taskId);
    try { const r = await requestIntervene(gid, runId, taskId); toast.success(r.existing ? "הבקשה כבר ממתינה לאישור" : "נשלחה בקשת אישור לעצירה. אשר אותה בלשונית התראות"); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "הבקשה נכשלה"); }
    finally { setBusyT(""); }
  };
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {rp.data && <Chip cls={VERDICT_CLS[rp.data.verdict]}>סיכום: {VERDICT_HE[rp.data.verdict] ?? rp.data.verdict}</Chip>}
        <Chip>{n("total")} משימות</Chip>
        {n("running") > 0 && <Chip cls="text-amber-500">{n("running")} רצות</Chip>}
        {n("done") > 0 && <Chip cls="text-emerald-500">{n("done")} הושלמו</Chip>}
        {n("failed") > 0 && <Chip cls="text-destructive">{n("failed")} נכשלו</Chip>}
        {n("stuck") > 0 && <Chip cls="text-destructive">{n("stuck")} תקועות</Chip>}
        {n("done_without_evidence") > 0 && <Chip cls="text-amber-500">{n("done_without_evidence")} בלי ראיות</Chip>}
        <Chip><bdi>{usd(s.run.costUsd)}</bdi></Chip>
      </div>
      {s.run.goal && <p dir="auto" className="line-clamp-2 break-words text-xs text-muted-foreground">מטרה: {s.run.goal}</p>}
      {s.run.error && <p className="break-words text-xs text-destructive">שגיאת ריצה: {s.run.error}</p>}
      {s.tasks.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">עדיין אין משימות בריצה הזו.</p>}
      <div className="flex flex-col">
        {s.tasks.map((t) => {
          const r = rt.get(t.id), isOpen = open === t.id;
          return (
            <div key={t.id} className="border-b border-border/50 py-2">
              <button onClick={() => setOpen(isOpen ? null : t.id)} aria-expanded={isOpen} className="flex min-h-11 w-full items-start gap-2 text-start">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="font-medium">{t.bot}</span>
                    <span className={TASK_CLS[t.status] ?? ""}>{TASK_HE[t.status] ?? t.status}</span>
                    {t.stuck && <span className="text-destructive">תקוע {mins(t.idleSec)}</span>}
                    {t.failureClass && <span className="text-destructive">{FAIL_HE[t.failureClass] ?? t.failureClass}</span>}
                  </div>
                  <div className="break-words text-sm">{t.title || "(ללא כותרת)"}</div>
                  <div className="text-[11px] text-muted-foreground">{usd(t.costUsd)} · {t.evidence} ראיות{r ? ` · ${CLAIM_HE[r.claim] ?? r.claim}` : ""}</div>
                </div>
                <ChevronDown className={cn("mt-1 size-4 shrink-0 transition-transform", isOpen && "rotate-180")} />
              </button>
              {isOpen && (
                <div className="mb-1 ms-1 flex flex-col gap-2 text-xs">
                  <div className="text-muted-foreground">פעולות: {t.actions.executed} בוצעו · {t.actions.failed} נכשלו · {t.actions.uncertain} לא ודאיות · {t.actions.blocked} נחסמו</div>
                  {t.result && <div dir="auto" className="break-words text-muted-foreground">תוצאה: {t.result}</div>}
                  {r && r.evidence.length > 0 && (
                    <div className="flex flex-col gap-1">
                      {r.evidence.map((e, i) => (
                        <div key={i} className="rounded-lg border border-border/60 px-2 py-1">
                          <div className="font-medium">{e.kind}</div>
                          <div dir="ltr" className="break-all text-muted-foreground">{e.ref}</div>
                          {e.note && <div dir="auto" className="break-words text-muted-foreground">{e.note}</div>}
                          <div dir="ltr" className="text-[10px] text-muted-foreground">sha256:{e.sha}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {adv(t.id).map((a, i) => <div key={i} className="rounded-lg bg-amber-500/10 px-2 py-1 text-amber-600 dark:text-amber-400">המלצה: {a.advice}</div>)}
                  {t.stuck && (
                    <button onClick={() => void ask(t.id)} disabled={!!busyT} className="min-h-11 rounded-lg border border-destructive/60 text-sm font-medium text-destructive disabled:opacity-50">
                      {busyT === t.id ? "שולח…" : "בקש אישור לעצירת העובד"}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {rp.data && rp.data.flags.length > 0 && <p className="text-[11px] text-muted-foreground">דגלים בדוח: {rp.data.flags.map((f) => ({ done_without_evidence: "הושלם בלי ראיות", stuck: "תקוע", uncertain_actions: "פעולות לא ודאיות" } as Record<string, string>)[f.flag] ?? f.flag).join(" · ")}</p>}
      <p className="text-[11px] text-muted-foreground">הלוח לקריאה בלבד. עצירה של עובד תקוע מתבצעת רק אחרי אישור שלך.</p>
    </div>
  );
}

// ---------- workers ----------
function WorkerRow({ b, i, gid, onChanged }: { b: TBot; i: number; gid: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState(b.role);
  const [web, setWeb] = useState(b.web);
  const [look, setLook] = useState(b.look);
  const [task, setTask] = useState("");
  const [saving, setSaving] = useState(false);
  const live = b.status === "work" || b.status === "think";
  const save = async () => {
    setSaving(true);
    try { await patchTeamBot(b.id, { role: role.trim(), web, look }); toast.success("נשמר"); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); }
    finally { setSaving(false); }
  };
  const assign = async () => {
    const t = task.trim();
    if (!t || saving) return;
    setSaving(true);
    try { await chatTeamBot(b.id, t, gid); setTask(""); toast.success(`המשימה נשלחה ל-${b.name}`); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השליחה נכשלה"); }
    finally { setSaving(false); }
  };
  return (
    <div className="border-b border-border/50 py-1">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-14 w-full items-center gap-3 text-start">
        <span className="size-9 shrink-0 rounded-full border border-border" style={{ background: DOTS[((b.look % 6) + 6) % 6] }} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm"><span className="truncate font-medium">{b.name}</span>{i === 0 && <Chip cls="text-amber-500">מנהל</Chip>}{live && <Chip cls="text-amber-500">עובד</Chip>}{b.web && <Chip>גלישה</Chip>}</div>
          <div className="truncate text-xs text-muted-foreground">{b.role || "ללא תפקיד"} · {usd(b.cost)}</div>
        </div>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="mb-2 flex flex-col gap-2">
          <textarea className={cn(fld, "py-2")} rows={2} value={role} onChange={(e) => setRole(e.target.value)} placeholder="תפקיד" />
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={web} onChange={(e) => setWeb(e.target.checked)} /> יכולת גלישה באינטרנט</label>
          <div className="flex gap-2" role="radiogroup" aria-label="דמות">
            {DOTS.map((c, k) => <button key={k} role="radio" aria-checked={look === k} aria-label={`דמות ${k + 1}`} onClick={() => setLook(k)} className={cn("size-10 rounded-full border-2", look === k ? "border-primary" : "border-transparent opacity-70")} style={{ background: c }} />)}
          </div>
          <button onClick={() => void save()} disabled={saving} className="min-h-11 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">שמור שינויים</button>
          <textarea className={cn(fld, "py-2")} rows={2} value={task} onChange={(e) => setTask(e.target.value)} placeholder={`שלח משימה ל-${b.name}`} />
          <button onClick={() => void assign()} disabled={saving || !task.trim() || live} className="min-h-11 rounded-lg border border-border text-sm disabled:opacity-50">{live ? "העובד עסוק" : "שלח משימה (עולה כסף)"}</button>
        </div>
      )}
    </div>
  );
}

// ---------- alerts ----------
type Alert = { key: string; level: "high" | "mid"; title: string; body: string };

function Alerts({ gid, runId, onCount, onChanged }: { gid: string; runId: string; onCount: (n: number) => void; onChanged: () => void }) {
  const ap = usePoll(() => getTeamApprovals(gid), 4000, `ap:${gid}`);
  const rn = usePoll(() => getTeamRuns(gid), 10000, `rn:${gid}`);
  const sv = usePoll<TSupervision>(() => getSupervision(gid, runId), 5000, `asv:${gid}:${runId}`);
  const [busyId, setBusyId] = useState("");
  const items: TApproval[] = ap.data?.items ?? [];
  const pending = items.filter((x) => String(x.state) === "pending");
  const stopReady = items.filter((x) => String(x.tool) === "stop_worker" && String(x.state) === "approved");
  const paused: TRunPause[] = (rn.data?.items ?? []).filter((x) => String(x.status) === "paused");
  const derived: Alert[] = [];
  (sv.data?.tasks ?? []).forEach((t) => {
    if (t.failureClass) derived.push({ key: `f${t.id}`, level: "high", title: `${t.bot}: ${FAIL_HE[t.failureClass] ?? t.failureClass}`, body: t.title });
    else if (t.stuck) derived.push({ key: `s${t.id}`, level: "mid", title: `${t.bot} תקוע ${mins(t.idleSec)}`, body: t.title });
  });
  const count = pending.length + stopReady.length + paused.length + derived.length;
  useEffect(() => { onCount(count); }, [count, onCount]);
  const act = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    if (busyId) return;
    setBusyId(id);
    try { await fn(); toast.success(ok); ap.reload(); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "הפעולה נכשלה"); }
    finally { setBusyId(""); }
  };
  if (!ap.data && !sv.data) return <div className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
  return (
    <div className="flex flex-col gap-2 p-3">
      {count === 0 && <p className="py-8 text-center text-sm text-muted-foreground">אין התראות פתוחות.</p>}
      {pending.map((it) => (
        <div key={it.id} className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
          <div className="flex items-start gap-2"><ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-500" /><div className="min-w-0 flex-1"><div className="font-medium">{it.botName} מבקש אישור</div><p className="break-words">{it.summary}</p></div></div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button disabled={!!busyId} onClick={() => void act(it.id, () => decideTeamApproval(it.id, "reject"), "נדחה")} className="min-h-11 rounded-lg border border-border bg-background font-medium disabled:opacity-50">דחה</button>
            <button disabled={!!busyId} onClick={() => void act(it.id, () => decideTeamApproval(it.id, "approve"), "אושר")} className="min-h-11 rounded-lg bg-primary font-medium text-primary-foreground disabled:opacity-50">אשר</button>
          </div>
        </div>
      ))}
      {stopReady.map((it) => (
        <div key={it.id} className="rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-sm">
          <div className="font-medium">אושרה עצירה של {it.botName}</div>
          <p className="break-words text-xs text-muted-foreground">{it.summary}</p>
          <button disabled={!!busyId} onClick={() => void act(it.id, async () => { const r = await applyIntervene(gid, it.runId || runId, it.id); if (!r.applied) throw new Error(r.reason === "not_stuck" ? "העובד כבר לא תקוע, לא בוצעה עצירה" : "העצירה לא בוצעה"); }, "העובד נעצר")} className="mt-2 min-h-11 w-full rounded-lg bg-destructive font-medium text-destructive-foreground disabled:opacity-50">בצע עצירה עכשיו</button>
        </div>
      ))}
      {paused.map((it) => (
        <div key={it.id} className="rounded-xl border border-sky-500/50 bg-sky-500/10 p-3 text-sm"><div className="font-medium">{it.botName}: ריצה מושהית</div><p className="text-xs text-muted-foreground">המשך או ביטול בכרטיס שבראש הצ׳אט.</p></div>
      ))}
      {derived.map((a) => (
        <div key={a.key} className={cn("rounded-xl border p-3 text-sm", a.level === "high" ? "border-destructive/50 bg-destructive/10" : "border-amber-500/50 bg-amber-500/10")}>
          <div className="flex items-start gap-2"><ShieldAlert className="mt-0.5 size-4 shrink-0" /><div className="min-w-0"><div className="font-medium">{a.title}</div><p dir="auto" className="break-words text-xs text-muted-foreground">{a.body}</p></div></div>
        </div>
      ))}
    </div>
  );
}

// ---------- sheet ----------
export function SupervisionSheet({ gid, bots, onClose, onChanged }: { gid: string; bots: TBot[]; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<"board" | "workers" | "alerts">("board");
  const [runId, setRunId] = useState("");
  const [alerts, setAlerts] = useState(0);
  const us = usePoll<TUsage>(() => getTeamUsage(gid), 6000, `us:${gid}`);
  const runs = us.data?.runs ?? [];
  useEffect(() => { if (!runId && runs[0]) setRunId((runs.find((r) => r.status === "running") ?? runs[0]).id); }, [runs, runId]);
  const cur = runs.find((r) => r.id === runId);
  const live = !!cur && (cur.status === "running" || cur.status === "waiting_approval");
  const tabs: ["board" | "workers" | "alerts", string][] = [["board", "לוח פיקוח"], ["workers", "עובדים"], ["alerts", alerts ? `התראות (${alerts})` : "התראות"]];
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/60 md:items-center md:justify-center" onClick={onClose}>
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl border border-border bg-background md:max-w-2xl md:rounded-2xl" onClick={(e) => e.stopPropagation()} style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
        <div className="flex items-center justify-between px-4 pt-3"><div className="font-medium">פיקוח וניהול הצוות</div><button onClick={onClose} aria-label="סגור" className="grid size-9 place-items-center rounded-full"><X className="size-5" /></button></div>
        <div className="flex gap-2 border-b border-border p-2">
          {tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={cn("min-h-10 flex-1 rounded-lg border text-sm", tab === k ? "border-primary bg-primary/10 font-medium" : "border-border", k === "alerts" && alerts > 0 && tab !== k && "border-destructive/60")}>{l}</button>)}
        </div>
        {tab !== "workers" && runs.length > 0 && (
          <div className="border-b border-border px-3 py-2">
            <select value={runId} onChange={(e) => setRunId(e.target.value)} className="min-h-10 w-full rounded-lg border border-border bg-background px-2 text-sm" aria-label="בחירת ריצה">
              {runs.map((r) => <option key={r.id} value={r.id}>{RUN_HE[r.status] ?? r.status} · {usd(r.cost)}{r.goal ? ` · ${r.goal.slice(0, 40)}` : ""}</option>)}
            </select>
          </div>
        )}
        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">
          {tab === "workers" && <div className="p-3">{bots.map((b, i) => <WorkerRow key={b.id} b={b} i={i} gid={gid} onChanged={onChanged} />)}{bots.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">אין עובדים בקבוצה.</p>}</div>}
          {tab !== "workers" && !runId && <p className="py-10 text-center text-sm text-muted-foreground">{us.data ? "עדיין אין ריצות בקבוצה הזו." : "טוען…"}</p>}
          {tab === "board" && runId && <Board gid={gid} runId={runId} live={live} onChanged={onChanged} />}
          {runId && <div hidden={tab !== "alerts"}><Alerts gid={gid} runId={runId} onCount={setAlerts} onChanged={onChanged} /></div>}
        </div>
      </div>
    </div>
  );
}
