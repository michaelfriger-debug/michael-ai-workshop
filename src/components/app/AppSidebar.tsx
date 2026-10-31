import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Bot, Clapperboard, Feather, Folder, Plus, Settings, X } from "lucide-react";
import { getAgents, getMockChats, getWorkspaceList } from "@/lib/api";
import { useLocalChats } from "@/lib/chatStore";
import { useApi } from "@/lib/useApi";
import { cn } from "@/lib/utils";
import { StatusDot } from "./StatusDot";
import { ChatActions } from "./ChatActions";
import { CreditsBadge } from "./CreditsBadge";

/** Each agent has its own cloud browser (noVNC behind Caddy basic auth, same origin). */
const LIVE_PATHS: Record<string, string> = {
  hermes: "live-browser",
  openclaw: "live-browser-openclaw",
};
const fullUrl = (p: string) => `/${p}/vnc.html?autoconnect=1&resize=scale&path=${p}/websockify`;
/** View-only stream, rendered at the browser's real size and shrunk with CSS so the whole screen fits. */
const thumbUrl = (p: string) => `/${p}/vnc_lite.html?path=${p}/websockify&view_only=true`;
const SCREEN_W = 1366; // matches Xvfb / Chromium window size on the server
const SCREEN_H = 900;
const LITE_BAR = 26; // vnc_lite status bar height (hidden above the frame)

/** Small live preview of the cloud browser, full sidebar width. Click opens the full live view. */
function LiveThumb({ path, name, onNavigate }: { path: string; name: string; onNavigate?: (() => void) | undefined }) {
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
      className="relative w-[112px] shrink-0 overflow-hidden rounded-md border border-sidebar-border bg-black"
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
      <a
        href={fullUrl(path)}
        target="_blank"
        rel="noopener"
        onClick={onNavigate}
        aria-label={`פתח את הדפדפן של ${name} בצפייה מלאה`}
        title={`הדפדפן של ${name} — לחץ לצפייה מלאה`}
        className="absolute inset-0"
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
  const workspaces = useApi(getWorkspaceList, [path], []);
  const mockChats = useApi(getMockChats, [], []);
  const localChats = useLocalChats();
  const localIds = new Set(localChats.map((c) => c.id));
  const chats = [...localChats.map((c) => ({ id: c.id, title: c.title })), ...mockChats];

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
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-3 px-4 py-4">
        <Link to="/" onClick={onNavigate} aria-label="חזרה למסך הבית" title="חזרה למסך הבית" className="-m-1 flex min-h-11 flex-1 items-center gap-3 rounded-lg p-1 hover:bg-sidebar-accent">
          <div className="grid size-9 place-items-center rounded-lg bg-user-bubble font-bold text-user-bubble-foreground">M</div>
          <span className="text-lg font-bold">Michael AI</span>
        </Link>
        {onClose && (
          <button aria-label="סגור תפריט" onClick={onClose} className="grid size-11 place-items-center rounded-lg hover:bg-sidebar-accent">
            <X className="size-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-3">
        <Link to="/" onClick={onNavigate} className={cn(item, "border border-sidebar-border bg-background")}>
          <Plus className="size-4" /> שיחה חדשה
        </Link>
        <Link to="/video" onClick={onNavigate} className={cn(item, "mt-1", is("/video") && active)}>
          <Clapperboard className="size-4" /> סרטונים
        </Link>

        <Label>סוכנים</Label>
        {agents.map((a) => {
          const livePath = LIVE_PATHS[a.id];
          return (
            <div key={a.id} className="mb-1 flex items-center gap-2">
              <Link to="/agent/$agentId" params={{ agentId: a.id }} onClick={onNavigate} className={cn(item, "min-w-0 flex-1 gap-2 px-2", is(`/agent/${a.id}`) && active)}>
                {a.id === "hermes" ? <Feather className="size-4 shrink-0" /> : <Bot className="size-4 shrink-0" />}
                <span className="min-w-0 flex-1 truncate" title={a.name}>{a.short || a.name}</span>
                <StatusDot status={a.status} />
              </Link>
              {livePath && <LiveThumb path={livePath} name={a.name} onNavigate={onNavigate} />}
            </div>
          );
        })}

        <Label>סביבות עבודה</Label>
        {workspaces.map((w) => (
          <Link key={w.id} to="/w/$workspaceId" params={{ workspaceId: w.id }} onClick={onNavigate} className={cn(item, is(`/w/${w.id}`) && active)}>
            <Folder className="size-4" /> {w.name}
          </Link>
        ))}
        <Link to="/w/new" onClick={onNavigate} className={cn(item, "text-muted-foreground")}>
          <Plus className="size-4" /> סביבה חדשה
        </Link>

        <Label>שיחות</Label>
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
                <span className="truncate">{c.title}</span>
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
        <Link to="/settings" onClick={onNavigate} className={cn(item, is("/settings") && active)}>
          <Settings className="size-4" /> הגדרות
          <CreditsBadge className="ms-auto" />
        </Link>
      </div>
    </div>
  );
}
