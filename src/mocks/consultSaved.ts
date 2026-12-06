import type { SavedDebateSummary, SavedSort } from "@/lib/api";

// Demo history (mock mode only). Saving itself is off in demo mode.
export function mockSavedList(q: string, sort: SavedSort): { items: SavedDebateSummary[]; limit: number } {
  const now = Date.now();
  const all: SavedDebateSummary[] = [
    { id: "sd_demo1", title: "האם להשיק מנוי שנתי או חודשי?", intensity: "calm", status: "done", step: 6, version: 8, createdAt: now - 26 * 3600e3, updatedAt: now - 25 * 3600e3, replies: 6, costUsd: 0.0268, models: ["google/gemini-3.6-flash", "anthropic/claude-sonnet-5.5"], budgets: [{ id: "db_demo1", budgetUsd: 0.1, spentUsd: 0.0268, remainingUsd: 0.0732 }] },
    { id: "sd_demo2", title: "לגייס מפתח נוסף או לקצר את מפת הדרכים?", intensity: "heated", status: "stopped", step: 3, version: 4, createdAt: now - 3 * 3600e3, updatedAt: now - 2 * 3600e3, replies: 3, costUsd: 0.0049, models: ["google/gemini-3.6-flash"], budgets: [{ id: "db_demo2", budgetUsd: 0.1, spentUsd: 0.0049, remainingUsd: 0.0951 }] },
  ];
  const f = q.trim() ? all.filter((d) => d.title.includes(q.trim())) : all;
  const s = [...f].sort((a, b) => (sort === "cost" ? b.costUsd - a.costUsd : sort === "created" ? b.createdAt - a.createdAt : sort === "title" ? a.title.localeCompare(b.title, "he") : b.updatedAt - a.updatedAt));
  return { items: s, limit: 200 };
}
