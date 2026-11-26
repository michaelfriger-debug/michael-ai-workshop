import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { AppSidebar } from "./AppSidebar";
import { BrowserTakeoverProvider } from "./BrowserTakeover";

const DrawerCtx = createContext<{ open: () => void }>({ open: () => {} });
export const useDrawer = () => useContext(DrawerCtx);

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <BrowserTakeoverProvider>
    <DrawerCtx.Provider value={{ open: () => setOpen(true) }}>
      <div className="flex h-dvh w-full overflow-hidden bg-background">
        <aside className="hidden w-72 shrink-0 border-l border-sidebar-border md:block">
          <AppSidebar />
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">{children}</main>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="תפריט">
          <div className="absolute inset-0 bg-foreground/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 right-0 w-[85%] max-w-xs shadow-xl animate-in slide-in-from-right">
            <AppSidebar onClose={() => setOpen(false)} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}
    </DrawerCtx.Provider>
    </BrowserTakeoverProvider>
  );
}
