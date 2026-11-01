import { useNavigate, useRouterState } from "@tanstack/react-router";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteWorkspace } from "@/lib/api";
import { cn } from "@/lib/utils";

/** "⋯" menu for a workspace: Delete (with confirmation). */
export function WorkspaceActions({ id, name, open, onOpenChange, onDeleted, className = "" }: {
  id: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });

  const remove = async () => {
    onOpenChange(false);
    if (!window.confirm(`למחוק את סביבת העבודה "${name}"?\nכל הסוכנים, הקבצים והשיחות שבה יימחקו. אי אפשר לשחזר.`)) return;
    try {
      await deleteWorkspace(id);
      toast.success("סביבת העבודה נמחקה");
      onDeleted();
      if (path === `/w/${id}` || path.startsWith(`/w/${id}/`)) void navigate({ to: "/" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "המחיקה נכשלה");
    }
  };

  return (
    <div className={cn("relative shrink-0", className)}>
      <button
        type="button"
        aria-label="אפשרויות סביבת עבודה"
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
          <div role="menu" className="absolute top-full left-0 z-50 mt-1 w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
            <button role="menuitem" type="button" onClick={() => { void remove(); }} className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-sm text-destructive hover:bg-accent">
              <Trash2 className="size-4" /> מחיקה
            </button>
          </div>
        </>
      )}
    </div>
  );
}
