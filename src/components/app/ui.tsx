import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Card({ title, icon, action, children, className }: { title: ReactNode; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card p-4 md:p-6", className)}>
      <div className="mb-3 flex min-h-11 items-center gap-2">
        {icon}
        <h2 className="flex-1 font-bold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Row({ children, meta, icon, onClick }: { children: ReactNode; meta?: ReactNode; icon?: ReactNode; onClick?: () => void }) {
  return (
    <div onClick={onClick} className="flex min-h-14 items-center gap-3 border-t border-border py-2 first:border-t-0">
      {icon}
      <div className="min-w-0 flex-1 truncate">{children}</div>
      {meta && <div className="shrink-0 text-sm text-muted-foreground">{meta}</div>}
    </div>
  );
}

export function Btn({ children, variant = "outline", className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "outline" | "ghost" | "danger" }) {
  return (
    <button
      {...p}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors disabled:opacity-50",
        variant === "primary" && "bg-primary text-primary-foreground hover:bg-primary/90",
        variant === "outline" && "border border-border hover:bg-accent",
        variant === "ghost" && "hover:bg-accent",
        variant === "danger" && "border border-destructive/40 text-destructive hover:bg-error-soft",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className="grid min-h-11 min-w-11 place-items-center">
      <span className={cn("flex h-6 w-11 items-center rounded-full p-0.5 transition-colors", checked ? "bg-success" : "bg-input")}>
        <span className={cn("size-5 rounded-full bg-background shadow transition-transform", checked ? "-translate-x-5" : "")} />
      </span>
    </button>
  );
}

export const inputCls = "min-h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-base outline-none focus:ring-2 focus:ring-ring";
