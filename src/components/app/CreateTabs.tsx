import { Link, useRouterState } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/video", label: "מחולל וידאו" },
  { to: "/story", label: "סיפור לסרט" },
] as const;

/** Shared tab bar for the two video creation pages. */
export function CreateTabs() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (
    <div role="tablist" aria-label="יצירת וידאו" className="mx-auto flex w-full max-w-6xl gap-2 px-4 pt-3 md:px-6">
      {TABS.map((t) => {
        const on = path === t.to || path.startsWith(t.to + "/");
        return (
          <Link
            key={t.to}
            to={t.to}
            role="tab"
            aria-selected={on}
            className={cn("flex min-h-11 items-center rounded-lg border border-border px-4 text-sm hover:bg-accent", on && "border-primary bg-accent font-medium")}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
