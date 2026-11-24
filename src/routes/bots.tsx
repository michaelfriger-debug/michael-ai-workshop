import { AttachButton, FileChips, useTextFiles, withFiles } from "@/components/app/FileAttach";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, Loader2, Play, Send, Square, Trash2, Users } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import {
  deleteBotTeam, getBotTeam, getModels, listBotTeams, messageBotTeam, startBotTeam, stopBotTeam,
  type BotTeam, type BotTeamSummary,
} from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/bots")({
  head: () => ({ meta: [{ title: "צוות בוטים · Michael AI" }, { name: "description", content: "מנהל שבונה ומנהל צוות בוטים לפרויקט" }, { property: "og:title", content: "צוות בוטים · Michael AI" }, { property: "og:description", content: "מנהל שבונה ומנהל צוות בוטים לפרויקט" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: BotsPage,
});

const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const STATUS: Record<BotTeam["status"], { txt: string; cls: string }> = {
  running: { txt: "עובד", cls: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-100" },
  done: { txt: "הסתיים", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" },
  stopped: { txt: "נעצר", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100" },
  failed: { txt: "נכשל", cls: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100" },
};
const hhmm = (t: number) => new Date(t).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const DEFAULT_MODEL = "google/gemini-2.5-flash";

function BotsPage() {
  const [brief, setBrief] = useState("");
  const [maxBots, setMaxBots] = useState(5);
  const [budget, setBudget] = useState("1");
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [models, setModels] = useState<{ id: string; name: string }[]>([]);
  const [teams, setTeams] = useState<BotTeamSummary[]>([]);
  const [team, setTeam] = useState<BotTeam | null>(null);
  const [starting, setStarting] = useState(false);
  const [msg, setMsg] = useState("");

  const loadList = async () => { try { setTeams(await listBotTeams()); } catch { /* ignore */ } };
  useEffect(() => {
    void loadList();
    getModels().then((r) => setModels(r.models.map((m) => ({ id: m.id, name: m.name })))).catch(() => { /* keep default only */ });
  }, []);

  // poll the open team while it works
  const openId = team?.id;
  const openRunning = team?.status === "running";
  useEffect(() => {
    if (!openId || !openRunning) return;
    const t = setInterval(() => {
      getBotTeam(openId).then(setTeam).catch(() => { /* try again */ });
    }, 4000);
    return () => clearInterval(t);
  }, [openId, openRunning]);
  useEffect(() => { if (team && team.status !== "running") void loadList(); }, [team?.status]);

  const open = async (id: string) => {
    try { setTeam(await getBotTeam(id)); }
    catch (e) { toast.error(e instanceof Error ? e.message : "טעינת הפרויקט נכשלה"); }
  };

  const start = async () => {
    const b = Number(budget);
    if (brief.trim().length < 10) { toast.error("תאר את הפרויקט במשפט או שניים"); return; }
    if (!(b > 0)) { toast.error("הגדר תקרת עלות"); return; }
    if (!window.confirm(`להפעיל את המנהל?\nעד ${maxBots} בוטים, תקרת עלות ${usd(b)}.`)) return;
    setStarting(true);
    try {
      const r = await startBotTeam({ brief: brief.trim(), maxBots, budget: b, model });
      toast.success("המנהל התחיל לעבוד. אפשר לסגור את הדף, תקבל התראה כשיסיים");
      setBrief("");
      await open(r.id);
      void loadList();
    } catch (e) { toast.error(e instanceof Error ? e.message : "ההפעלה נכשלה"); }
    finally { setStarting(false); }
  };

  const att = useTextFiles();
  const stop = async () => {
    if (!team) return;
    try { await stopBotTeam(team.id); toast("עוצר בסיום הצעד הנוכחי…"); } catch (e) { toast.error(e instanceof Error ? e.message : "העצירה נכשלה"); }
  };
  const send = async () => {
    const t = withFiles(msg.trim(), att.files);
    if (!team || !t) return;
    try { await messageBotTeam(team.id, t); setMsg(""); att.clear(); toast.success("ההוראה נשלחה למנהל"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השליחה נכשלה"); }
  };
  const remove = async () => {
    if (!team || !window.confirm("למחוק את הפרויקט והדוח שלו?")) return;
    try { await deleteBotTeam(team.id); setTeam(null); void loadList(); } catch (e) { toast.error(e instanceof Error ? e.message : "המחיקה נכשלה"); }
  };
  const copyReport = async () => {
    if (!team?.report) return;
    try { await navigator.clipboard.writeText(team.report); toast.success("הדוח הועתק"); } catch { toast.error("ההעתקה נכשלה"); }
  };

  const field = "min-h-11 rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring";
  const activeBots = team?.bots.filter((b) => b.status !== "removed") ?? [];

  return (
    <>
      <PageHeader title="צוות בוטים" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-6">

          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Users className="size-5" /> פרויקט חדש</h2>
            <p className="mt-1 text-sm text-muted-foreground">תאר למנהל את הפרויקט. הוא בונה לבד צוות בוטים, מחלק משימות, ובסוף מגיש דוח.</p>
            <textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={3} aria-label="תיאור הפרויקט"
              placeholder="אני רוצה להשיק אפליקציה ללימוד עברית לדוברי רוסית. תחקור מתחרים, תכתוב תוכן שיווקי ותכין תוכנית השקה."
              className="mt-3 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring" />
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <label className="flex items-center gap-2">מקסימום בוטים
                <select value={maxBots} onChange={(e) => setMaxBots(Number(e.target.value))} className={field}>
                  {[2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2">תקרת עלות ($)
                <input type="number" min={0.1} step="0.5" inputMode="decimal" dir="ltr" value={budget} onChange={(e) => setBudget(e.target.value)} className={cn(field, "w-24")} />
              </label>
            </div>
            <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">מודל המנהל
              <select value={model} onChange={(e) => setModel(e.target.value)} className={cn(field, "min-w-0 flex-1")} dir="ltr">
                {!models.some((m) => m.id === DEFAULT_MODEL) && <option value={DEFAULT_MODEL}>{DEFAULT_MODEL}</option>}
                {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => { void start(); }} disabled={starting}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
              {starting ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} תן למנהל לעבוד
            </button>
            <p className="mt-2 text-xs text-muted-foreground">הבוטים חוקרים, מנתחים וכותבים בלבד. הם לא שולחים הודעות ולא מבצעים פעולות מחוץ למערכת.</p>
          </section>

          {team && (
            <section className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-muted-foreground">הפרויקט</div>
                  <p className="text-sm">{team.brief}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={cn("rounded-md px-2 py-0.5 text-xs", STATUS[team.status].cls)}>{STATUS[team.status].txt}</span>
                  <span className="text-xs text-muted-foreground"><bdi dir="ltr">{usd(team.cost)} / {usd(team.budget)}</bdi></span>
                </div>
              </div>

              {activeBots.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {activeBots.map((b) => (
                    <div key={b.name} className={cn("rounded-lg border p-3", b.status === "working" ? "border-2 border-primary" : "border-border")}>
                      <div className="text-sm font-medium">{b.name}{b.web && <span className="ms-1 text-xs text-muted-foreground">· חיפוש</span>}</div>
                      <div className="line-clamp-2 text-xs text-muted-foreground">{b.role}</div>
                      <div className="mt-1 text-xs">
                        {b.status === "working" ? <span className="inline-flex items-center gap-1 text-primary"><Loader2 className="size-3 animate-spin" /> עובד עכשיו</span>
                          : b.tasks > 0 ? <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><Check className="size-3" /> {b.tasks} משימות · <bdi dir="ltr">{usd(b.cost)}</bdi></span>
                          : <span className="text-muted-foreground">ממתין</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <div className="mb-1 text-sm font-medium">יומן המנהל</div>
                <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg bg-muted/50 p-2 text-xs leading-relaxed">
                  {team.log.map((l, i) => <li key={i}><span className="text-muted-foreground"><bdi dir="ltr">{hhmm(l.at)}</bdi></span> {l.text}</li>)}
                  {team.status === "running" && <li className="text-muted-foreground">…</li>}
                </ul>
              </div>

              {team.status === "running" && (
                <div className="flex flex-wrap gap-2">
                  <div className="w-full empty:hidden"><FileChips files={att.files} onRemove={att.remove} /></div>
                  <AttachButton onFiles={(l) => void att.add(l)} className="rounded-lg" />
                  <input value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(); }} placeholder="שלח הוראה למנהל באמצע העבודה" aria-label="הוראה למנהל" className={cn(field, "min-w-0 flex-1")} />
                  <button type="button" onClick={() => { void send(); }} aria-label="שלח" className="grid size-11 place-items-center rounded-lg border border-border hover:bg-accent"><Send className="size-4" /></button>
                  <button type="button" onClick={() => { void stop(); }} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent"><Square className="size-4" /> עצור הכל</button>
                </div>
              )}
              {team.error && <p className="text-sm text-destructive">{team.error}</p>}

              {team.report && (
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-sm font-medium">הדוח הסופי</span>
                    <button type="button" onClick={() => { void copyReport(); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent"><Copy className="size-4" /> העתק</button>
                  </div>
                  <div dir="auto" className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-background p-3 text-sm leading-relaxed">{team.report}</div>
                </div>
              )}

              {team.status !== "running" && (
                <button type="button" onClick={() => { void remove(); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm text-destructive hover:bg-accent"><Trash2 className="size-4" /> מחק פרויקט</button>
              )}
            </section>
          )}

          {teams.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-muted-foreground">פרויקטים קודמים</h2>
              <ul className="space-y-2">
                {teams.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => { void open(t.id); }} className={cn("flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 text-start hover:bg-accent", team?.id === t.id && "border-primary")}>
                      <span className="min-w-0 flex-1 truncate text-sm">{t.brief}</span>
                      <span className={cn("shrink-0 rounded-md px-2 py-0.5 text-xs", STATUS[t.status].cls)}>{STATUS[t.status].txt}</span>
                      <span className="shrink-0 text-xs text-muted-foreground"><bdi dir="ltr">{usd(t.cost)}</bdi></span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
