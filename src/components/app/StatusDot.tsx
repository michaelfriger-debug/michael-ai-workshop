import type { AgentStatus } from "@/mocks/data";
import { cn } from "@/lib/utils";

const label: Record<AgentStatus, string> = { online: "מחובר", offline: "מנותק", busy: "עסוק" };

export function StatusDot({ status, className }: { status: AgentStatus; className?: string }) {
  return (
    <span
      role="img"
      aria-label={label[status]}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        status === "online" && "bg-success",
        status === "busy" && "bg-send",
        status === "offline" && "bg-muted-foreground",
        className,
      )}
    />
  );
}
export const statusLabel = label;
