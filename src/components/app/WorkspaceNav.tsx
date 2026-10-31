import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

export const sections = [
  { id: "agents", label: "סוכנים" },
  { id: "tasks", label: "משימות" },
  { id: "prompts", label: "ספריית פרומפטים" },
  { id: "results", label: "תוצאות" },
  { id: "activity", label: "פעילות" },
  { id: "memory", label: "זיכרון" },
] as const;
export type SectionId = (typeof sections)[number]["id"];

export function WorkspaceNav({ workspaceId, current }: { workspaceId: string; current?: string }) {
  const cls = (on: boolean) => cn("inline-flex min-h-11 shrink-0 items-center rounded-full border border-border px-4 text-sm", on ? "bg-primary text-primary-foreground" : "hover:bg-accent");
  return (
    <nav aria-label="אזורי הסביבה" className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      <Link to="/w/$workspaceId" params={{ workspaceId }} className={cls(!current)}>סקירה</Link>
      {sections.map((s) => (
        <Link key={s.id} to="/w/$workspaceId/$section" params={{ workspaceId, section: s.id }} className={cls(current === s.id)}>{s.label}</Link>
      ))}
    </nav>
  );
}
