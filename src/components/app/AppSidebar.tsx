import { Link, useRouterState } from "@tanstack/react-router";
import { Bot, Feather, Folder, Plus, Settings, X } from "lucide-react";
import { getAgents, getMockChats, getWorkspaceList } from "@/lib/api";
import { useLocalChats } from "@/lib/chatStore";
import { useApi } from "@/lib/useApi";
import { cn } from "@/lib/utils";
import { StatusDot } from "./StatusDot";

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
  const chats = [...localChats.map((c) => ({ id: c.id, title: c.title })), ...mockChats];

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
          <Link key={a.id} to="/agent/$agentId" params={{ agentId: a.id }} onClick={onNavigate} className={cn(item, is(`/agent/${a.id}`) && active)}>
            {a.id === "hermes" ? <Feather className="size-4" /> : <Bot className="size-4" />}
            <span className="flex-1">{a.name}</span>
            <StatusDot status={a.status} />
          </Link>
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
        {chats.map((c) => (
          <Link key={c.id} to="/chat/$chatId" params={{ chatId: c.id }} onClick={onNavigate} className={cn(item, "truncate", is(`/chat/${c.id}`) && active)}>
            <span className="truncate">{c.title}</span>
          </Link>
        ))}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <Link to="/settings" onClick={onNavigate} className={cn(item, is("/settings") && active)}>
          <Settings className="size-4" /> הגדרות
        </Link>
      </div>
    </div>
  );
}
