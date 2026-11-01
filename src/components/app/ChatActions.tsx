import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Lock, LockOpen, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteLocalChat, renameLocalChat, toggleLockLocalChat, useLocalChats } from "@/lib/chatStore";
import { cn } from "@/lib/utils";

/** "⋯" menu for a regular chat: Rename, Lock/Unlock, Delete (with confirmation; refused while locked). */
export function ChatActions({ id, title, open, onOpenChange, className = "" }: {
  id: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const locked = useLocalChats().find((c) => c.id === id)?.locked === true;

  const rename = () => {
    onOpenChange(false);
    const t = window.prompt("שם חדש לשיחה", title);
    if (t && t.trim()) renameLocalChat(id, t);
  };

  const toggleLock = () => {
    onOpenChange(false);
    const now = toggleLockLocalChat(id);
    toast(now ? "השיחה ננעלה ולא ניתן למחוק אותה" : "הנעילה בוטלה");
  };

  const remove = () => {
    onOpenChange(false);
    if (locked) { toast.error("השיחה נעולה. בטל את הנעילה כדי למחוק"); return; }
    if (!window.confirm(`למחוק את השיחה "${title}"?\nאי אפשר לשחזר אותה.`)) return;
    if (!deleteLocalChat(id)) { toast.error("השיחה נעולה"); return; }
    if (path === `/chat/${id}`) void navigate({ to: "/" });
  };

  return (
    <div className={cn("relative shrink-0", className)}>
      <button
        type="button"
        aria-label="אפשרויות שיחה"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpenChange(!open); }}
        className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => onOpenChange(false)} />
          <div role="menu" className="absolute top-full left-0 z-50 mt-1 w-48 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
            <button role="menuitem" type="button" onClick={rename} className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-sm hover:bg-accent">
              <Pencil className="size-4" /> שינוי שם
            </button>
            <button role="menuitem" type="button" onClick={toggleLock} className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-sm hover:bg-accent">
              {locked ? <><LockOpen className="size-4" /> ביטול נעילה</> : <><Lock className="size-4" /> נעילה</>}
            </button>
            <button role="menuitem" type="button" onClick={remove} aria-disabled={locked}
              className={cn("flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-sm text-destructive hover:bg-accent", locked && "opacity-40")}>
              <Trash2 className="size-4" /> מחיקה
            </button>
          </div>
        </>
      )}
    </div>
  );
}
