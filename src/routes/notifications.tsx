import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, CheckCheck, Check, ListChecks, Mail, Pencil, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { addNotification, clearNotifications, editNotification, getNotifications, getOpenTasks, markNotificationsRead, updateNotifications, type AppNotification } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/notifications")({
  head: () => ({ meta: [{ title: "התראות · Michael AI" }, { name: "description", content: "התראות מ־Hermes, OpenClaw וסרטונים" }, { property: "og:title", content: "התראות · Michael AI" }, { property: "og:description", content: "התראות מ־Hermes, OpenClaw וסרטונים" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: NotificationsPage,
});

const SOURCE: Record<AppNotification["source"], { icon: string; label: string }> = {
  hermes: { icon: "⏰", label: "Hermes" },
  openclaw: { icon: "🦞", label: "OpenClaw" },
  video: { icon: "🎬", label: "סרטונים" },
  system: { icon: "🔔", label: "מערכת" },
};

function timeAgo(at: number): string {
  const s = Math.floor((Date.now() - at) / 1000);
  if (s < 60) return "עכשיו";
  if (s < 3600) return `לפני ${Math.floor(s / 60)} דק׳`;
  if (s < 86400) return `לפני ${Math.floor(s / 3600)} שע׳`;
  return new Date(at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
}

const ping = () => window.dispatchEvent(new Event("michael-ai-notifications"));

/** A task reminder (sent by the task system): it opens the task list with done / snooze instead of a chat. */
export function isTaskReminder(n: Pick<AppNotification, "source" | "title">): boolean {
  return String(n.source) === "tasks" || /^⏰\uFE0F?\s*תזכורת/u.test(n.title);
}

function NotificationsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | AppNotification["source"]>("all");
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [openTasks, setOpenTasks] = useState<number | null>(null);
  const load = async () => {
    getOpenTasks().then((t) => setOpenTasks(t.length), () => setOpenTasks(null));
    try { setItems((await getNotifications()).items); }
    catch (e) { toast.error(e instanceof Error ? e.message : "טעינת ההתראות נכשלה"); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => { void load(); }, 30_000);
    return () => clearInterval(t);
  }, []);

  const open = async (n: AppNotification) => {
    if (!n.read) { setItems((p) => p.map((x) => (x.id === n.id ? { ...x, read: true } : x))); void markNotificationsRead(n.id).catch(() => {}); }
    ping();
    if (isTaskReminder(n)) { void navigate({ to: "/tasks/snooze", search: { ids: "" } }); return; }
    void navigate({ to: n.url || "/" });
  };
  const readAll = async () => {
    await markNotificationsRead().catch(() => {});
    setItems((p) => p.map((x) => ({ ...x, read: true })));
    ping();
  };
  const clearAll = async () => {
    if (!window.confirm("למחוק את כל ההתראות?")) return;
    await clearNotifications().catch(() => {});
    setItems([]);
    setSelected(new Set());
    ping();
  };

  const shown = filter === "all" ? items : items.filter((n) => n.source === filter);
  const unread = items.filter((n) => !n.read).length;
  const selIds = shown.filter((n) => selected.has(n.id)).map((n) => n.id);
  const allSelected = shown.length > 0 && selIds.length === shown.length;

  const toggle = (id: string) => setSelected((p) => { const s = new Set(p); if (s.has(id)) s.delete(id); else s.add(id); return s; });
  const stopEditing = () => { setEditing(false); setSelected(new Set()); };

  // add / edit form (id set = editing an existing notification)
  const [form, setForm] = useState<{ id?: string; title: string; body: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!form) return;
    const title = form.title.trim();
    const body = form.body.trim();
    if (!title && !body) { toast.error("אין מה לשמור"); return; }
    setSaving(true);
    try {
      if (form.id) {
        await editNotification(form.id, { title: title || "הערה", body });
        setItems((p) => p.map((n) => (n.id === form.id ? { ...n, title: title || "הערה", body } : n)));
        toast.success("ההתראה עודכנה");
      } else {
        const item = await addNotification({ title: title || "הערה", body });
        setItems((p) => [item, ...p]);
        toast.success("ההתראה נוספה");
      }
      setForm(null);
      ping();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "השמירה נכשלה");
    } finally { setSaving(false); }
  };

  const apply = async (action: "read" | "unread" | "delete") => {
    if (selIds.length === 0) return;
    if (action === "delete" && !window.confirm(`למחוק ${selIds.length} התראות?`)) return;
    const ids = new Set(selIds);
    try {
      await updateNotifications(selIds, action);
      setItems((p) => action === "delete" ? p.filter((n) => !ids.has(n.id)) : p.map((n) => (ids.has(n.id) ? { ...n, read: action === "read" } : n)));
      setSelected(new Set());
      ping();
      if (action === "delete") toast.success("ההתראות נמחקו");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "הפעולה נכשלה");
    }
  };

  const barBtn = "flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm hover:bg-accent disabled:opacity-40 disabled:hover:bg-transparent";

  return (
    <>
      <PageHeader title="התראות" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl p-4 md:p-6">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {(["all", "hermes", "openclaw", "video", "system"] as const).map((f) => (
              <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={cn("min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent", filter === f && "border-primary bg-accent font-medium")}>
                {f === "all" ? "הכול" : `${SOURCE[f].icon} ${SOURCE[f].label}`}
              </button>
            ))}
            <div className="flex-1" />
            {!editing && unread > 0 && (
              <button type="button" onClick={() => { void readAll(); }} className={cn(barBtn, "text-muted-foreground")}>
                <CheckCheck className="size-4" /> סמן הכול כנקרא
              </button>
            )}
            <button type="button" onClick={() => setForm({ title: "", body: "" })} className={barBtn}>
              <Plus className="size-4" /> הוספה
            </button>
            {items.length > 0 && (
              <button type="button" onClick={() => (editing ? stopEditing() : setEditing(true))} className={cn(barBtn, editing && "bg-accent font-medium")}>
                {editing ? <><Check className="size-4" /> סיום</> : <><Pencil className="size-4" /> עריכה</>}
              </button>
            )}
          </div>

          {form && (
            <div className="mb-3 space-y-2 rounded-xl border border-border bg-card p-3">
              <div className="text-sm font-medium">{form.id ? "עריכת התראה" : "התראה / הערה חדשה"}</div>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="כותרת" aria-label="כותרת"
                className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:ring-1 focus:ring-ring" />
              <textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="תוכן" aria-label="תוכן" rows={4}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring" />
              <div className="flex gap-2">
                <button type="button" disabled={saving} onClick={() => { void save(); }} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
                  {saving ? "שומר…" : "שמור"}
                </button>
                <button type="button" onClick={() => setForm(null)} className="min-h-11 rounded-lg px-4 text-sm hover:bg-accent">ביטול</button>
              </div>
            </div>
          )}

          {editing && (
            <div className="mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-border bg-card p-1">
              <button type="button" onClick={() => setSelected(allSelected ? new Set() : new Set(shown.map((n) => n.id)))} className={barBtn}>
                <input type="checkbox" readOnly checked={allSelected} className="size-4 accent-primary" tabIndex={-1} /> בחר הכול
              </button>
              <span className="text-xs text-muted-foreground">{selIds.length} נבחרו</span>
              <div className="flex-1" />
              <button type="button" disabled={!selIds.length} onClick={() => { void apply("read"); }} className={barBtn}><CheckCheck className="size-4" /> נקרא</button>
              <button type="button" disabled={!selIds.length} onClick={() => { void apply("unread"); }} className={barBtn}><Mail className="size-4" /> לא נקרא</button>
              <button type="button" disabled={!selIds.length} onClick={() => { void apply("delete"); }} className={cn(barBtn, "text-destructive")}><Trash2 className="size-4" /> מחק</button>
              <button type="button" onClick={() => { void clearAll(); }} className={cn(barBtn, "text-muted-foreground")}>מחק את כולן</button>
            </div>
          )}

          {!editing && openTasks !== null && openTasks > 0 && (
            <button type="button" onClick={() => { void navigate({ to: "/tasks/snooze", search: { ids: "" } }); }}
              className="mb-3 flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 text-start hover:bg-accent">
              <ListChecks className="size-5 shrink-0" />
              <span className="flex-1 text-sm"><span className="font-medium">{openTasks} משימות פתוחות</span><span className="text-muted-foreground"> · התזכורות עליהן ימשיכו עד שתסמן בוצע או תדחה</span></span>
              <span className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">טפל</span>
            </button>
          )}
          {loading && <p className="text-sm text-muted-foreground">טוען…</p>}
          {!loading && shown.length === 0 && (
            <div className="mt-16 flex flex-col items-center gap-2 text-center text-muted-foreground">
              <Bell className="size-8" />
              <p>אין התראות{filter !== "all" ? " בקטגוריה הזו" : ""}</p>
              <p className="text-xs">תזכורות של Hermes, משימות של OpenClaw וסרטונים שמוכנים יופיעו כאן.</p>
            </div>
          )}
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {shown.map((n) => (
              <li key={n.id} className="flex items-stretch">
                <button type="button" onClick={() => { if (editing) toggle(n.id); else void open(n); }}
                  className={cn("flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-start hover:bg-accent", !n.read && "bg-accent/40", editing && selected.has(n.id) && "bg-accent")}>
                  {editing && <input type="checkbox" readOnly checked={selected.has(n.id)} tabIndex={-1} aria-label="בחר התראה" className="mt-1 size-4 shrink-0 accent-primary" />}
                  <span className="mt-0.5 text-lg" aria-hidden>{SOURCE[n.source]?.icon ?? "🔔"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={cn("truncate text-sm", !n.read && "font-semibold")}>{n.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(n.at)}</span>
                    </span>
                    {n.body && <span className="mt-0.5 line-clamp-3 block text-sm text-muted-foreground">{n.body}</span>}
                    {isTaskReminder(n) && !editing && <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary">✅ בוצע · ⏰ דחה ←</span>}
                  </span>
                  {!n.read && <span className="mt-2 size-2 shrink-0 rounded-full bg-sky-500" aria-label="לא נקרא" />}
                </button>
                {editing && (
                  <button type="button" aria-label="ערוך התראה" onClick={() => setForm({ id: n.id, title: n.title, body: n.body })}
                    className="grid w-12 shrink-0 place-items-center text-muted-foreground hover:bg-accent hover:text-foreground">
                    <Pencil className="size-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
