import { useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Bot, Feather, Folder, MonitorPlay, Plus, Settings, X } from "lucide-react";

/** Live view of the agents' browser (noVNC behind Caddy basic auth, same origin). */
const LIVE_BROWSER_URL = "/live-browser/vnc.html?autoconnect=1&resize=scale&path=live-browser/websockify";
import { getAgents, getMockChats, getWorkspaceList } from "@/lib/api";
import { useLocalChats } from "@/lib/chatStore";
import { useApi } from "@/lib/useApi";
import { cn } from "@/lib/utils";
import { StatusDot } from "./StatusDot";
import { ChatActions } from "./ChatActions";
import { CreditsBadge } from "./CreditsBadge";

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
        <div className="grid size-9 place-items-center rounded-lg bg-user-bubble font-bold text-user-bubble-foreground">M</div>
        <span className="flex-1 text-lg font-bold">Michael AI</span>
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

        <Label>סוכנים</Label>
        {agents.map((a) => (
          <div key={a.id} className={cn("flex items-center rounded-lg transition-colors hover:bg-sidebar-accent", is(`/agent/${a.id}`) && active)}>
            <Link to="/agent/$agentId" params={{ agentId: a.id }} onClick={onNavigate} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 text-[15px]">
              {a.id === "hermes" ? <Feather className="size-4" /> : <Bot className="size-4" />}
              <span className="flex-1 truncate">{a.name}</span>
              <StatusDot status={a.status} />
            </Link>
            <a
              href={LIVE_BROWSER_URL}
              target="_blank"
              rel="noopener"
              onClick={onNavigate}
              aria-label={`צפה בדפדפן של ${a.name}`}
              title="דפדפן ענן — צפייה חיה"
              className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            >
              <MonitorPlay className="size-4" />
            </a>
          </div>
        ))}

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
