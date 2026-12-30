import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Bell, Bot, Brain, Building2, Clapperboard, Feather, Folder, Globe, Headset, ImagePlay, Lock, Mic, Monitor, Network, Phone, Plus, Search, Settings, Users, X } from "lucide-react";
import { getAgents, getMockChats, getNotifications, getWorkspaceList } from "@/lib/api";
import { useActiveChats } from "@/lib/activeChats";
import { useLocalChats } from "@/lib/chatStore";
import { useApi } from "@/lib/useApi";
import { cn } from "@/lib/utils";
import { StatusDot } from "./StatusDot";
import { ChatActions } from "./ChatActions";
import { WorkspaceActions } from "./WorkspaceActions";
import { CreditsBadge } from "./CreditsBadge";
import { Button } from "@/components/ui/button";
import { LIVE_PATHS, thumbUrl, type LiveAgent } from "@/lib/liveBrowser";
import { useBrowserTakeover } from "./BrowserTakeover";
export { fullUrl, thumbUrl } from "@/lib/liveBrowser";

const SCREEN_W = 1366; // matches Xvfb / Chromium window size on the server
const SCREEN_H = 900;
const LITE_BAR = 26; // vnc_lite status bar height (hidden above the frame)

/** Small live preview of the cloud browser, full sidebar width. Click opens the full live view. */
function LiveThumb({ agent, path, name, onNavigate }: { agent: LiveAgent; path: string; name: string; onNavigate?: (() => void) | undefined }) {
  const takeover = useBrowserTakeover();
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.18);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setScale(w / SCREEN_W);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={boxRef}
      className="relative w-[112px] shrink-0 touch-pan-y overflow-hidden rounded-md border border-sidebar-border bg-black"
      style={{ aspectRatio: `${SCREEN_W} / ${SCREEN_H}` }}
    >
      <iframe
        src={thumbUrl(path)}
        title={`הדפדפן של ${name} — תצוגה מקדימה`}
        tabIndex={-1}
        className="pointer-events-none absolute border-0"
        style={{
          width: SCREEN_W,
          height: SCREEN_H + LITE_BAR,
          left: 0,
          top: -LITE_BAR * scale,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
        }}
      />
      <Button
        variant="ghost"
        onClick={() => { onNavigate?.(); takeover.open(agent); }}
        aria-label={`פתח חלונית השתלטות על ${name}`}
        title={`הדפדפן של ${name} — פתח חלונית השתלטות`}
        className="absolute inset-0 h-full w-full rounded-none p-0 hover:bg-transparent"
      />
      <span className="pointer-events-none absolute bottom-0.5 left-0.5 size-1.5 animate-pulse rounded-full bg-red-500" aria-hidden />

    </div>
  );
}

const item =
  "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-[15px] transition-colors hover:bg-sidebar-accent";
const active = "bg-sidebar-accent shadow-sm ring-1 ring-sidebar-border";

function Label({ children }: { children: React.ReactNode }) {
  return <div className="mt-5 mb-1 px-3 text-xs text-muted-foreground">{children}</div>;
}

export function AppSidebar({ onNavigate, onClose }: { onNavigate?: () => void; onClose?: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const is = (p: string) => path === p || path.startsWith(p + "/");
  const agents = useApi(getAgents, [], []);
  const [wsTick, setWsTick] = useState(0);
  const [wsMenuFor, setWsMenuFor] = useState<string | null>(null);
  const workspaces = useApi(getWorkspaceList, [path, wsTick], []);
  const mockChats = useApi(getMockChats, [], []);
  const localChats = useLocalChats();
  const activeChats = useActiveChats();
  const localIds = new Set(localChats.map((c) => c.id));
  // ---------- Unread notifications badge (refreshes every minute and when the list changes) ----------
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const load = () => { getNotifications().then((r) => setUnread(r.unread)).catch(() => {}); };
    load();
    const t = setInterval(load, 60_000);
    window.addEventListener("michael-ai-notifications", load);
    window.addEventListener("focus", load);
    return () => { clearInterval(t); window.removeEventListener("michael-ai-notifications", load); window.removeEventListener("focus", load); };
  }, [path]);

  // ---------- Chat search (titles + message text) ----------
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const qn = query.trim().toLowerCase();
  type ChatRow = { id: string; title: string; snippet?: string | undefined; locked?: boolean | undefined };
  const allChats: ChatRow[] = [
    ...localChats.map((c): ChatRow | null => {
      if (!qn || c.title.toLowerCase().includes(qn)) return { id: c.id, title: c.title, locked: c.locked };
      const hit = c.messages.find((m) => m.content?.toLowerCase().includes(qn));
      if (!hit) return null;
      const i = hit.content.toLowerCase().indexOf(qn);
      const from = Math.max(0, i - 25);
      const snippet = (from > 0 ? "…" : "") + hit.content.slice(from, i + qn.length + 35).replace(/\s+/g, " ") + "…";
      return { id: c.id, title: c.title, snippet, locked: c.locked };
    }).filter((x): x is ChatRow => x !== null),
    ...mockChats.filter((c) => !qn || c.title.toLowerCase().includes(qn)).map((c) => ({ id: c.id, title: c.title })),
  ];
  const chats = allChats;
  // Ctrl/⌘+K focuses the search box
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  /** Highlights the search text inside a string. */
  const mark = (text: string) => {
    if (!qn) return text;
    const i = text.toLowerCase().indexOf(qn);
    if (i < 0) return text;
    return <>{text.slice(0, i)}<mark className="rounded bg-amber-200 px-0.5 text-inherit dark:bg-amber-700">{text.slice(i, i + qn.length)}</mark>{text.slice(i + qn.length)}</>;
  };

  // "⋯" menu + long-press on mobile
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const cancelPress = () => {
    if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null; }
  };
  const startPress = (id: string) => {
    longPressed.current = false;
    cancelPress();
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      setMenuFor(id);
      navigator.vibrate?.(20);
    }, 500);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-3 px-4 py-4">
        <Link to="/" onClick={onNavigate} aria-label="חזרה למסך הבית" title="חזרה למסך הבית" className="-m-1 flex min-h-11 flex-1 items-center gap-3 rounded-lg p-1 hover:bg-sidebar-accent">
          <div className="grid size-9 place-items-center rounded-lg bg-user-bubble font-bold text-user-bubble-foreground">M</div>
          <span className="text-lg font-bold">Michael AI</span>
        </Link>
        <Link to="/notifications" onClick={onNavigate} aria-label={unread ? `התראות, ${unread} חדשות` : "התראות"} title="התראות"
          className={cn("relative grid size-11 shrink-0 place-items-center rounded-lg hover:bg-sidebar-accent", is("/notifications") && "bg-sidebar-accent")}>
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute top-1 left-1 grid min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-5 text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Link>
        {onClose && (
          <button aria-label="סגור תפריט" onClick={onClose} className="grid size-11 place-items-center rounded-lg hover:bg-sidebar-accent">
            <X className="size-5" />
          </button>
        )}
      </div>

      <nav className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 pb-24">
        <Link to="/" onClick={onNavigate} className={cn(item, "border border-sidebar-border bg-background")}>
          <Plus className="size-4" /> שיחה חדשה
        </Link>
        <Link to="/video" onClick={onNavigate} className={cn(item, "mt-1", (is("/video") || is("/story")) && active)}>
          <Clapperboard className="size-4" /> סרטונים
        </Link>
        <Link to="/animate" onClick={onNavigate} className={cn(item, "mt-1", is("/animate") && active)}>
          <ImagePlay className="size-4" /> תמונה לסרטון
        </Link>
        <Link to="/podcast" onClick={onNavigate} className={cn(item, "mt-1", is("/podcast") && active)}>
          <Mic className="size-4" /> פודקאסט
        </Link>
        <Link to="/war-room" onClick={onNavigate} className={cn(item, "mt-1", is("/war-room") && active)}>
          <Users className="size-4" /> חדר התייעצות
        </Link>
        <Link to="/groups" onClick={onNavigate} className={cn(item, "mt-1", is("/groups") && active)}>
          <Building2 className="size-4" /> הצוות שלי
        </Link>
        <Link to="/manager" onClick={onNavigate} className={cn(item, "mt-1", is("/manager") && active)}>
          <Network className="size-4" /> מנהל
        </Link>
        <Link to="/telephony" onClick={onNavigate} className={cn(item, "mt-1", is("/telephony") && active)}>
          <Phone className="size-4" /> טלפוניה
        </Link>
        <Link to="/site-check" onClick={onNavigate} className={cn(item, "mt-1", is("/site-check") && active)}>
          <Globe className="size-4" /> בדיקת אתר
        </Link>
        {/* a separate service behind the same sign-in, so a full page load and not a router link */}
        <a href="/wa-agents/" onClick={onNavigate} className={cn(item, "mt-1")}>
          <Headset className="size-4" /> סוכני שירות
        </a>

        <Label>סוכנים</Label>
        {agents.map((a) => {
          const liveAgent = a.id === "hermes" || a.id === "openclaw" ? a.id : null;
          const livePath = liveAgent ? LIVE_PATHS[liveAgent] : null;
          return (
            <div key={a.id} className="mb-1 flex items-center gap-2">
              <Link to="/agent/$agentId" params={{ agentId: a.id }} onClick={onNavigate} className={cn(item, "min-w-0 flex-1 gap-2 px-2", is(`/agent/${a.id}`) && active)}>
                {a.id === "hermes" ? <Feather className="size-4 shrink-0" /> : <Bot className="size-4 shrink-0" />}
                <span className="min-w-0 flex-1 truncate" title={a.name}>{a.short || a.name}</span>
                <StatusDot status={a.status} />
              </Link>
              {liveAgent && livePath && <LiveThumb agent={liveAgent} path={livePath} name={a.name} onNavigate={onNavigate} />}
            </div>
          );
        })}

        <Label>סביבות עבודה</Label>
        {workspaces.map((w) => {
          const wsMenuOpen = wsMenuFor === w.id;
          return (
            <div key={w.id} className={cn("group flex items-center rounded-lg transition-colors hover:bg-sidebar-accent", is(`/w/${w.id}`) && active)}>
              <Link to="/w/$workspaceId" params={{ workspaceId: w.id }} onClick={onNavigate} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 text-[15px]">
                <Folder className="size-4 shrink-0" /> <span className="min-w-0 flex-1 truncate">{w.name}</span>
              </Link>
              <WorkspaceActions
                id={w.id}
                name={w.name}
                open={wsMenuOpen}
                onOpenChange={(o) => setWsMenuFor(o ? w.id : null)}
                onDeleted={() => setWsTick((t) => t + 1)}
                className={cn(!wsMenuOpen && "md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100")}
              />
            </div>
          );
        })}
        <Link to="/w/new" onClick={onNavigate} className={cn(item, "text-muted-foreground")}>
          <Plus className="size-4" /> סביבה חדשה
        </Link>

        <Label>שיחות</Label>
        <div className="relative mb-1">
          <Search className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }}
            placeholder="חיפוש בשיחות…"
            aria-label="חיפוש בשיחות"
            className="min-h-11 w-full rounded-lg border border-sidebar-border bg-background pe-9 ps-9 text-base outline-none focus:ring-1 focus:ring-ring"
          />
          {query && (
            <button type="button" aria-label="נקה חיפוש" onClick={() => { setQuery(""); searchRef.current?.focus(); }} className="absolute top-1/2 left-1 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-sidebar-accent">
              <X className="size-4" />
            </button>
          )}
        </div>
        {qn && chats.length === 0 && <div className="px-3 py-2 text-sm text-muted-foreground">לא נמצאו שיחות</div>}
        {chats.map((c) => {
          const editable = localIds.has(c.id);
          const menuOpen = menuFor === c.id;
          return (
            <div
              key={c.id}
              className={cn("group flex items-center rounded-lg transition-colors hover:bg-sidebar-accent", is(`/chat/${c.id}`) && active)}
            >
              <Link
                to="/chat/$chatId"
                params={{ chatId: c.id }}
                onClick={(e) => {
                  if (longPressed.current) { e.preventDefault(); longPressed.current = false; return; }
                  onNavigate?.();
                }}
                onTouchStart={() => { if (editable) startPress(c.id); }}
                onTouchEnd={cancelPress}
                onTouchMove={cancelPress}
                onContextMenu={(e) => { if (editable) { e.preventDefault(); setMenuFor(c.id); } }}
                className="flex min-h-11 min-w-0 flex-1 select-none items-center rounded-lg px-3 text-[15px] [-webkit-touch-callout:none]"
              >
                <span className="min-w-0 py-1">
                  <span className="flex items-center gap-1.5">
                    {c.locked && <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="שיחה נעולה" />}
                    <span className="block truncate">{mark(c.title)}</span>
                  </span>
                  {c.snippet && <span className="block truncate text-xs text-muted-foreground">{mark(c.snippet)}</span>}
                </span>
                {activeChats.has(c.id) && (
                  <span role="status" aria-label="הצ'אט עובד עכשיו" title="עובד עכשיו…" className="ms-2 size-2.5 shrink-0 animate-pulse rounded-full bg-sky-500" />
                )}
              </Link>
              {editable && (
                <ChatActions
                  id={c.id}
                  title={c.title}
                  open={menuOpen}
                  onOpenChange={(o) => setMenuFor(o ? c.id : null)}
                  className={cn(!menuOpen && "md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100")}
                />
              )}
            </div>
          );
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <div className="mb-1 flex gap-1">
          <Link to="/memory" onClick={onNavigate} className={cn(item, "justify-center gap-2 px-2 text-sm", is("/memory") && active)}>
            <Brain className="size-4" /> זיכרון
          </Link>
          <Link to="/computer" onClick={onNavigate} className={cn(item, "justify-center gap-2 px-2 text-sm", is("/computer") && active)}>
            <Monitor className="size-4" /> מחשב
          </Link>
        </div>
        <Link to="/settings" onClick={onNavigate} className={cn(item, is("/settings") && active)}>
          <Settings className="size-4" /> הגדרות
          <CreditsBadge className="ms-auto" />
        </Link>
      </div>
    </div>
  );
}
