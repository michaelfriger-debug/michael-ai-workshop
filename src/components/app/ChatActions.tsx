import { useNavigate, useRouterState } from "@tanstack/react-router";
import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Lock, LockOpen, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { deleteLocalChat, moveLocalChat, renameLocalChat, toggleLockLocalChat, useLocalChats } from "@/lib/chatStore";
import { cn } from "@/lib/utils";

/** "⋯" menu for a regular chat: Rename, Move, Lock/Unlock, Delete (with confirmation; refused while locked).
 *  Rendered in a portal so it is never clipped by the sidebar's scroll area; flips upward when there is no room below. */
export function ChatActions({ id, title, open, onOpenChange, className = "" }: {
  id: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const all = useLocalChats();
  const index = all.findIndex((c) => c.id === id);
  const locked = all[index]?.locked === true;
  const isFirst = index <= 0;
  const isLast = index < 0 || index === all.length - 1;
  const move = (to: "up" | "down" | "top" | "bottom") => { moveLocalChat(id, to); };

  // window.prompt / confirm run after the menu has closed
  const later = (fn: () => void) => { onOpenChange(false); setTimeout(fn, 0); };

  const rename = () => later(() => {
    const t = window.prompt("שם חדש לשיחה", title);
    if (t && t.trim()) renameLocalChat(id, t);
  });

  const toggleLock = () => {
    onOpenChange(false);
    const now = toggleLockLocalChat(id);
    toast(now ? "השיחה ננעלה ולא ניתן למחוק אותה" : "הנעילה בוטלה");
  };

  const remove = () => later(() => {
    if (locked) { toast.error("השיחה נעולה. בטל את הנעילה כדי למחוק"); return; }
    if (!window.confirm(`למחוק את השיחה "${title}"?\nאי אפשר לשחזר אותה.`)) return;
    if (!deleteLocalChat(id)) { toast.error("השיחה נעולה"); return; }
    if (path === `/chat/${id}`) void navigate({ to: "/" });
  });

  const item = "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-3 text-sm";

  return (
    <div className={cn("relative shrink-0", className)}>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="אפשרויות שיחה"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
            className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" sideOffset={4} collisionPadding={10} className="z-50 w-48 p-1">
          <DropdownMenuItem onSelect={rename} className={item}>
            <Pencil className="size-4" /> שינוי שם
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={isFirst} onSelect={() => move("top")} className={item}>
            <ArrowUpToLine className="size-4" /> הצמד לראש
          </DropdownMenuItem>
          <DropdownMenuItem disabled={isFirst} onSelect={() => move("up")} className={item}>
            <ArrowUp className="size-4" /> הזז למעלה
          </DropdownMenuItem>
          <DropdownMenuItem disabled={isLast} onSelect={() => move("down")} className={item}>
            <ArrowDown className="size-4" /> הזז למטה
          </DropdownMenuItem>
          <DropdownMenuItem disabled={isLast} onSelect={() => move("bottom")} className={item}>
            <ArrowDownToLine className="size-4" /> הזז לתחתית
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={toggleLock} className={item}>
            {locked ? <><LockOpen className="size-4" /> ביטול נעילה</> : <><Lock className="size-4" /> נעילה</>}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={remove} className={cn(item, "text-destructive focus:text-destructive", locked && "opacity-40")}>
            <Trash2 className="size-4" /> מחיקה
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
