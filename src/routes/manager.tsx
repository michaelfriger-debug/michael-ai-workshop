import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Network, Pause, Play, Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { createManagerJob, getManagerJobs, getManagerRuns, managerJobAction, type ManagerJob } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/manager")({
  head: () => ({ meta: [{ title: "מנהל · Michael AI" }, { name: "description", content: "משימות מתוזמנות והיסטוריית הרצות של Hermes" }] }),
  component: ManagerPage,
});

const PRESETS: { label: string; value: string }[] = [
  { label: "כל יום ב-08:00", value: "0 8 * * *" },
  { label: "ימי חול ב-08:30", value: "30 8 * * 1-5" },
  { label: "כל 3 שעות", value: "every 3h" },
  { label: "כל שעה", value: "every 1h" },
  { label: "ראשון ב-09:00", value: "0 9 * * 0" },
  { label: "מותאם אישית…", value: "custom" },
];

function describe(schedule: string): string {
  const p = PRESETS.find((x) => x.value === schedule);
  return p ? p.label : schedule;
}
function when(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
}

function ManagerPage() {
  const [tab, setTab] = useState<"sched" | "hist">("sched");
  const [jobs, setJobs] = useState<ManagerJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<{ name: string; preset: string; custom: string; prompt: string } | null>(null);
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
    if (!name) return toast.error("חסר שם למשימה");
    if (!schedule) return toast.error("חסר לוח זמנים");
    if (!prompt) return toast.error("חסר תיאור של המשימה");
    setBusy("new");
    try {
      await createManagerJob({ name, schedule, prompt });
      toast.success("המשימה נוצרה. התוצאה תגיע להתראות");
      setForm(null);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "יצירת המשימה נכשלה"); }
    finally { setBusy(null); }
  };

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
                        <div className="text-xs text-muted-foreground">{describe(j.schedule)} · הבא: {when(j.nextRunAt)}</div>
                      </div>
                      <span className={cn("shrink-0 rounded-md px-2 py-0.5 text-xs", j.enabled ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" : "bg-muted text-muted-foreground")}>
                        {j.enabled ? "פעיל" : "מושהה"}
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
                      <button type="button" disabled={busy === j.id} onClick={() => { void act(j, "delete"); }} className={cn(small, "text-destructive hover:text-destructive")}><Trash2 className="size-4" /> מחק</button>
                    </div>
                  </li>
                ))}
              </ul>

              {form ? (
                <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                  <div className="text-sm font-medium">משימה מתוזמנת חדשה</div>
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="שם המשימה" aria-label="שם המשימה" className={field} />
                  <select value={form.preset} onChange={(e) => setForm({ ...form, preset: e.target.value })} aria-label="מתי להריץ" className={field}>
                    {PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                  </select>
                  {form.preset === "custom" && (
                    <input dir="ltr" value={form.custom} onChange={(e) => setForm({ ...form, custom: e.target.value })} placeholder="0 9 * * *  או  every 2h" aria-label="לוח זמנים מותאם" className={field} />
                  )}
                  <textarea value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} rows={4} placeholder="מה Hermes צריך לעשות בכל הרצה?" aria-label="תיאור המשימה"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring" />
                  <div className="flex gap-2">
                    <button type="button" disabled={busy === "new"} onClick={() => { void save(); }} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy === "new" ? "יוצר…" : "צור משימה"}</button>
                    <button type="button" onClick={() => setForm(null)} className="min-h-11 rounded-lg px-4 text-sm hover:bg-accent">ביטול</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setForm({ name: "", preset: PRESETS[0]!.value, custom: "", prompt: "" })} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                  <Plus className="size-4" /> משימה מתוזמנת חדשה
                </button>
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
              <pre dir="auto" className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-card p-3 text-xs leading-relaxed">
                {runsLoading ? "טוען…" : runs.trim() || "אין הרצות להצגה"}
              </pre>
            </>
          )}
        </div>
      </div>
    </>
  );
}
