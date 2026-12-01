import type { ReactNode } from "react";
import { Menu } from "lucide-react";
import { useDrawer } from "./AppShell";
import { ThemeToggle } from "./ThemeToggle";

export function PageHeader({ title, children, actions, themeOnMobile = true }: { title: ReactNode; children?: ReactNode; actions?: ReactNode; themeOnMobile?: boolean }) {
  const { open } = useDrawer();
  return (
    <header className="flex min-h-16 shrink-0 items-center gap-2 border-b border-border px-2 md:px-5">
      <button aria-label="פתח תפריט" onClick={open} className="grid size-11 place-items-center rounded-lg hover:bg-accent md:hidden">
        <Menu className="size-5" />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-2 font-bold md:text-lg">{title}</div>
      {children}
      {actions}
      <div className={themeOnMobile ? "contents" : "max-md:hidden"}><ThemeToggle /></div>
    </header>
  );
}
