import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, CheckCheck, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { clearNotifications, getNotifications, markNotificationsRead, type AppNotification } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/notifications")({
  head: () => ({ meta: [{ title: "התראות · Michael AI" }, { name: "description", content: "התראות מ־Hermes, OpenClaw וסרטונים" }] }),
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

function NotificationsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | AppNotification["source"]>("all");

  const load = async () => {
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
    window.dispatchEvent(new Event("michael-ai-notifications"));
    void navigate({ to: n.url || "/" });
  };
  const readAll = async () => {
    await markNotificationsRead().catch(() => {});
    setItems((p) => p.map((x) => ({ ...x, read: true })));
    window.dispatchEvent(new Event("michael-ai-notifications"));
  };
  const clearAll = async () => {
    if (!window.confirm("למחוק את כל ההתראות?")) return;
    await clearNotifications().catch(() => {});
    setItems([]);
    window.dispatchEvent(new Event("michael-ai-notifications"));
  };

  const shown = filter === "all" ? items : items.filter((n) => n.source === filter);
  const unread = items.filter((n) => !n.read).length;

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
            {unread > 0 && (
              <button type="button" onClick={() => { void readAll(); }} className="flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">
                <CheckCheck className="size-4" /> סמן הכול כנקרא
              </button>
            )}
            {items.length > 0 && (
              <button type="button" onClick={() => { void clearAll(); }} aria-label="מחק את כל ההתראות" className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent">
                <Trash2 className="size-4" />
              </button>
            )}
          </div>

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
              <li key={n.id}>
                <button type="button" onClick={() => { void open(n); }} className={cn("flex w-full items-start gap-3 px-4 py-3 text-start hover:bg-accent", !n.read && "bg-accent/40")}>
                  <span className="mt-0.5 text-lg" aria-hidden>{SOURCE[n.source]?.icon ?? "🔔"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={cn("truncate text-sm", !n.read && "font-semibold")}>{n.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(n.at)}</span>
                    </span>
                    {n.body && <span className="mt-0.5 line-clamp-3 block text-sm text-muted-foreground">{n.body}</span>}
                  </span>
                  {!n.read && <span className="mt-2 size-2 shrink-0 rounded-full bg-sky-500" aria-label="לא נקרא" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
