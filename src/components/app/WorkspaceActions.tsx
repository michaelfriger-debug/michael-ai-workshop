import { useNavigate, useRouterState } from "@tanstack/react-router";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { deleteWorkspace } from "@/lib/api";
import { cn } from "@/lib/utils";

/** "⋯" menu for a workspace: Delete (with confirmation).
 *  Rendered in a portal so it is never clipped by the sidebar's scroll area; flips upward when there is no room below. */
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

  const doRemove = async () => {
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
  // confirm runs after the menu has closed
  const remove = () => { onOpenChange(false); setTimeout(() => { void doRemove(); }, 0); };

  return (
    <div className={cn("relative shrink-0", className)}>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="אפשרויות סביבת עבודה"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
            className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="end" sideOffset={4} collisionPadding={10} className="z-50 w-44 p-1">
          <DropdownMenuItem onSelect={remove} className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-3 text-sm text-destructive focus:text-destructive">
            <Trash2 className="size-4" /> מחיקה
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
