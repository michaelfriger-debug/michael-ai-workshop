import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Network, Pause, Pencil, Play, Plus, RefreshCw, Sun, Trash2, Zap } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { createManagerJob, editManagerJob, getManagerJobs, getManagerRuns, managerJobAction, type ManagerJob } from "@/lib/api";
import { ReminderDeliveries } from "@/components/app/ReminderDeliveries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/manager")({
  head: () => ({ meta: [{ title: "מנהל · Michael AI" }, { name: "description", content: "משימות מתוזמנות והיסטוריית הרצות של Hermes" }, { property: "og:title", content: "מנהל · Michael AI" }, { property: "og:description", content: "משימות מתוזמנות והיסטוריית הרצות של Hermes" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: ManagerPage,
});

const PRESETS: { label: string; value: string }[] = [
  { label: "כל יום ב-07:30", value: "30 7 * * *" },
  { label: "כל יום ב-08:00", value: "0 8 * * *" },
  { label: "ימי חול ב-08:30", value: "30 8 * * 1-5" },
  { label: "כל 3 שעות", value: "every 3h" },
  { label: "כל שעה", value: "every 1h" },
  { label: "ראשון ב-09:00", value: "0 9 * * 0" },
  { label: "מותאם אישית…", value: "custom" },
];

// Hermes shows one-time jobs as "once at <date>" in the zone they were created with (often UTC); the exact time is nextRunAt.
const isOnce = (schedule: string) => /^once\b/i.test(schedule);
function describe(schedule: string, nextRunAt: string | null = null): string {
  if (isOnce(schedule)) return nextRunAt ? `פעם אחת: ${when(nextRunAt)}` : "פעם אחת (הסתיימה)";
  const p = PRESETS.find((x) => x.value === schedule);
  if (p) return p.label;
  if (/^\d{4}-\d{2}-\d{2}T/.test(schedule) && Number.isFinite(Date.parse(schedule))) return `פעם אחת: ${when(schedule)}`;
  return schedule;
}
const MORNING_PROMPT = `אתה הרמס, העוזר האישי של מיכאל. עליך לייצר תדריך בוקר תמציתי, חד ומעשי בעברית.

מבנה התדריך (קצר וממוקד, בלי מריחות):
1. ☀️ בוקר טוב מיכאל - שעה ותאריך עדכניים בישראל, ומזג האוויר הצפוי להיום (טמפרטורה וגשם אם יש).
2. 📰 כותרות היום - 2-3 אירועים מרכזיים מהארץ ומהעולם (בדוק ברשת מהבוקר בלבד, עובדות מאומתות).
3. 📈 שווקים וקריפטו - סטטוס קצרצר של ביטקוין, אתריום, ומגמה בחוזים העתידיים/בורסה.
4. ⏰ תזכורת פוקוס יומית - משפט מוטיבציה אחד ממוקד לעשייה והתמקדות במשימות החשובות של היום.

שמור על שפה טבעית, מקצועית וישירה. אל תמציא מידע שאינו מאומת.`;
type Form = { id?: string; name: string; preset: string; custom: string; prompt: string; deliver: string };
const newForm = (): Form => ({ name: "", preset: PRESETS[0]!.value, custom: "", prompt: "", deliver: "local" });
function when(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short" });
}

function ManagerPage() {
  const [tab, setTab] = useState<"sched" | "hist">("sched");
  const [jobs, setJobs] = useState<ManagerJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [histId, setHistId] = useState("");
  const [runs, setRuns] = useState("");
  const [runsLoading, setRunsLoading] = useState(false);

  const load = async () => {
    try { setJobs((await getManagerJobs()).jobs); }
    catch (e) { toast.error(e instanceof Error ? e.message : "טעינת המשימות נכשלה"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const loadRuns = async (id: string) => {
    setRunsLoading(true);
    try { setRuns((await getManagerRuns(id || undefined)).text); }
    catch (e) { setRuns(""); toast.error(e instanceof Error ? e.message : "טעינת ההיסטוריה נכשלה"); }
    finally { setRunsLoading(false); }
  };
  useEffect(() => { if (tab === "hist") void loadRuns(histId); }, [tab, histId]);

  const act = async (j: ManagerJob, action: "pause" | "resume" | "run" | "delete") => {
    if (action === "delete" && !window.confirm(`למחוק את המשימה "${j.name}"?`)) return;
    setBusy(j.id);
    try {
      await managerJobAction(j.id, action);
      toast.success(action === "run" ? "המשימה תרוץ בסבב הקרוב" : action === "delete" ? "המשימה נמחקה" : action === "pause" ? "המשימה הושהתה" : "המשימה הופעלה");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "הפעולה נכשלה"); }
    finally { setBusy(null); }
  };

  const save = async () => {
    if (!form) return;
    const schedule = (form.preset === "custom" ? form.custom : form.preset).trim();
    const name = form.name.trim();
    const prompt = form.prompt.trim();
    if (!name) { toast.error("חסר שם למשימה"); return; }
    if (!schedule) { toast.error("חסר לוח זמנים"); return; }
    if (!prompt) { toast.error("חסר תיאור של המשימה"); return; }
    setBusy("new");
    try {
      if (form.id) await editManagerJob(form.id, { name, schedule, prompt, deliver: form.deliver });
      else await createManagerJob({ name, schedule, prompt, deliver: form.deliver });
      toast.success(form.id ? "המשימה עודכנה" : form.deliver === "local" ? "המשימה נוצרה. התוצאה תגיע להתראות" : "המשימה נוצרה");
      setForm(null);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "יצירת המשימה נכשלה"); }
    finally { setBusy(null); }
  };

  const edit = (j: ManagerJob) => {
    const known = PRESETS.some((p) => p.value === j.schedule && p.value !== "custom");
    setForm({ id: j.id, name: j.name, preset: known ? j.schedule : "custom", custom: known ? "" : isOnce(j.schedule) ? j.nextRunAt ?? "" : j.schedule, prompt: j.prompt, deliver: "local" });
    window.scrollTo?.({ top: document.body.scrollHeight, behavior: "smooth" });
  };

  // "hermes cron runs" prints: <run id> <status> job=<id> source=<builtin|direct> <time>
  const jobName = (id: string) => jobs.find((x) => x.id.startsWith(id) || id.startsWith(x.id))?.name ?? id;
  const runRows = runs.split("\n").filter((l) => l.trim()).map((l) => {
    const m = /^(\S+)\s+(\S+)\s+job=(\S+)\s+source=(\S+)\s+(\S+)/.exec(l.trim());
    return m ? { ok: m[2] === "completed", status: m[2]!, job: jobName(m[3]!), source: m[4] === "builtin" ? "מתוזמן" : "הרצה ידנית", at: m[5]! } : null;
  });
  const parsedRuns = runRows.every((r) => r) && runRows.length > 0 && runs.trim() ? (runRows as NonNullable<(typeof runRows)[number]>[]) : null;

  const tabBtn = (id: "sched" | "hist", label: string) => (
    <button type="button" onClick={() => setTab(id)} aria-pressed={tab === id}
      className={cn("min-h-11 rounded-lg border border-border px-4 text-sm hover:bg-accent", tab === id && "border-primary bg-accent font-medium")}>{label}</button>
  );
  const small = "flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40";
  const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring";

  return (
    <>
      <PageHeader title="מנהל" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-3 p-4 md:p-6">
          <div className="flex items-center gap-2">
            <Network className="size-5 text-muted-foreground" aria-hidden />
            <p className="flex-1 text-sm text-muted-foreground">משימות מתוזמנות של Hermes. כל תוצאה נכנסת להתראות.</p>
          </div>
          <div className="flex gap-2">{tabBtn("sched", `מתוזמנות (${jobs.length})`)}{tabBtn("hist", "היסטוריה")}</div>

          {tab === "sched" && (
            <>
              {loading && <p className="text-sm text-muted-foreground">טוען…</p>}
              {!loading && jobs.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">אין משימות מתוזמנות עדיין</p>}
              <ul className="space-y-2">
                {jobs.map((j) => (
                  <li key={j.id} className="rounded-xl border border-border bg-card p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{j.name}</div>
                        <div className="text-xs text-muted-foreground">{describe(j.schedule, j.nextRunAt)} · הבא: {when(j.nextRunAt)}</div>
                      </div>
                      <span className={cn("shrink-0 rounded-md px-2 py-0.5 text-xs", j.enabled ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" : "bg-muted text-muted-foreground")}>
                        {isOnce(j.schedule) ? (j.enabled ? "נקבעה" : j.lastRunAt ? "הסתיימה" : "מושהית") : j.enabled ? "פעיל" : "מושהה"}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      הרצה אחרונה: {when(j.lastRunAt)}{j.lastStatus ? ` · ${j.lastStatus === "ok" ? "הצליחה" : "נכשלה"}` : ""}
                      {j.lastError ? ` · ${j.lastError.slice(0, 80)}` : ""}
                    </div>
                    <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{j.prompt}</p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <button type="button" disabled={busy === j.id} onClick={() => { void act(j, "run"); }} className={small}><Zap className="size-4" /> הרץ עכשיו</button>
                      <button type="button" disabled={busy === j.id} onClick={() => { void act(j, j.enabled ? "pause" : "resume"); }} className={small}>
                        {j.enabled ? <><Pause className="size-4" /> השהה</> : <><Play className="size-4" /> הפעל</>}
                      </button>
                      <button type="button" disabled={busy === j.id} onClick={() => edit(j)} className={small}><Pencil className="size-4" /> ערוך</button>
                      <button type="button" disabled={busy === j.id} onClick={() => { void act(j, "delete"); }} className={cn(small, "text-destructive hover:text-destructive")}><Trash2 className="size-4" /> מחק</button>
                    </div>
                  </li>
                ))}
              </ul>
              <ReminderDeliveries />

              {form ? (
                <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                  <div className="text-sm font-medium">{form.id ? "עריכת משימה" : "משימה מתוזמנת חדשה"}</div>
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="שם המשימה" aria-label="שם המשימה" className={field} />
                  <select value={form.preset} onChange={(e) => setForm({ ...form, preset: e.target.value })} aria-label="מתי להריץ" className={field}>
                    {PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                  {form.preset === "custom" && (
                    <input dir="ltr" value={form.custom} onChange={(e) => setForm({ ...form, custom: e.target.value })} placeholder="0 9 * * *  או  every 2h" aria-label="לוח זמנים מותאם" className={field} />
                  )}
                  <textarea value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} rows={4} placeholder="מה Hermes צריך לעשות בכל הרצה?" aria-label="תיאור המשימה"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring" />
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    לאן לשלוח את התוצאה
                    <select value={form.deliver} onChange={(e) => setForm({ ...form, deliver: e.target.value })} aria-label="יעד שליחה" className={field}>
                      <option value="local">התראות באפליקציה</option>
                      <option value="telegram">טלגרם</option>
                    </select>
                  </label>
                  <div className="flex gap-2">
                    <button type="button" disabled={busy === "new"} onClick={() => { void save(); }} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy === "new" ? "שומר…" : form.id ? "שמור שינויים" : "צור משימה"}</button>
                    <button type="button" onClick={() => setForm(null)} className="min-h-11 rounded-lg px-4 text-sm hover:bg-accent">ביטול</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setForm(newForm())} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                    <Plus className="size-4" /> משימה מתוזמנת חדשה
                  </button>
                  <button type="button" onClick={() => setForm({ ...newForm(), name: "סיכום בוקר", preset: "30 7 * * *", prompt: MORNING_PROMPT })} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                    <Sun className="size-4" /> סיכום בוקר
                  </button>
                </div>
              )}
            </>
          )}

          {tab === "hist" && (
            <>
              <div className="flex items-center gap-2">
                <select value={histId} onChange={(e) => setHistId(e.target.value)} aria-label="סינון לפי משימה" className={field}>
                  <option value="">כל המשימות</option>
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
                </select>
                <button type="button" onClick={() => { void loadRuns(histId); }} aria-label="רענן" className="grid size-11 shrink-0 place-items-center rounded-lg border border-border hover:bg-accent">
                  <RefreshCw className={cn("size-4", runsLoading && "animate-spin")} />
                </button>
              </div>
              {parsedRuns && !runsLoading ? (
                <ul className="space-y-2">
                  {parsedRuns.map((r, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{r.job}</div>
                        <div className="text-xs text-muted-foreground">{r.source} · {when(r.at)}</div>
                      </div>
                      <span className={cn("shrink-0 rounded-md px-2 py-0.5 text-xs", r.ok ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100")}>
                        {r.ok ? "הצליחה" : r.status}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <pre dir="auto" className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-card p-3 text-xs leading-relaxed">
                  {runsLoading ? "טוען…" : runs.trim() || "אין הרצות להצגה"}
                </pre>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
