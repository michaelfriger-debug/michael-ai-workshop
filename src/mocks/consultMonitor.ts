import type { ConsultMonitor } from "@/lib/api";

// Demo data for the monitoring screen (mock mode only). Numbers only, like the real endpoint.
export function mockConsultMonitor(days: number): ConsultMonitor {
  const now = Date.now();
  const g = (key: string, replies: number, failed: number, truncated: number, cost: number, ttft: number, total: number) => ({
    key, replies, ok: replies - failed, failed, truncated, costUsd: cost, avgCostUsd: replies - failed ? +(cost / (replies - failed)).toFixed(6) : null,
    ttftP50: ttft, ttftP90: Math.round(ttft * 1.6), totalP50: total, totalP90: Math.round(total * 1.5), overWorst: 0, noCostData: 0,
  });
  return {
    days, from: now - days * 86400e3, generatedAt: now,
    totals: { replies: 31, failed: 2, truncated: 1, costUsd: 0.1412, debates: 5, budgetRefusals: 1, overBudgetDebates: 0, overWorst: 0, todayUsd: 0.0268 },
    byModel: [g("anthropic/claude-sonnet-5.5", 6, 0, 0, 0.1102, 760, 12800), g("google/gemini-3.6-flash", 23, 2, 1, 0.0291, 820, 1900), g("anthropic/claude-haiku-5.5", 2, 0, 0, 0.0019, 600, 1500)],
    byPersona: [g("strategist", 12, 0, 0, 0.1201, 800, 9000), g("skeptic", 10, 1, 1, 0.0121, 830, 1900), g("maverick", 9, 1, 0, 0.009, 790, 1800)],
    byRole: [g("verdict", 5, 0, 0, 0.0951, 760, 12800), g("opening", 15, 1, 0, 0.0251, 810, 1900), g("critique", 10, 1, 1, 0.019, 840, 2000), g("followup", 1, 0, 0, 0.002, 600, 1500)],
    byDay: Array.from({ length: days }, (_, i) => ({ day: new Date(now - (days - 1 - i) * 86400e3).toISOString().slice(0, 10), replies: i === days - 1 ? 6 : i % 3, failed: i === days - 2 ? 1 : 0, costUsd: i === days - 1 ? 0.0268 : +(0.012 * (i % 3)).toFixed(4) })),
    debates: [
      { id: "db_demo1", createdAt: now - 3600e3, replies: 6, failed: 0, truncated: 0, spentUsd: 0.0268, budgetUsd: 0.1, usedPct: 27, reservedUsd: 0, refusals: 0, overBudget: false },
      { id: "db_demo2", createdAt: now - 26 * 3600e3, replies: 10, failed: 1, truncated: 1, spentUsd: 0.0912, budgetUsd: 0.1, usedPct: 91, reservedUsd: 0, refusals: 1, overBudget: false },
    ],
    alerts: [
      { key: "debate_near_cap:db_demo2", kind: "debate_near_cap", title: "דיון קרוב לתקרת התקציב", text: "דיון db_demo2: $0.0912 מתוך $0.1", state: "open", firstAt: now - 26 * 3600e3, lastAt: now - 26 * 3600e3, count: 1, notifiedAt: now - 26 * 3600e3, ackedAt: null },
      { key: "truncations", kind: "truncations", title: "תשובות קטועות", text: "2 תשובות קטועות ב-24 השעות האחרונות", state: "closed", firstAt: now - 30 * 3600e3, lastAt: now - 27 * 3600e3, count: 2, notifiedAt: now - 30 * 3600e3, ackedAt: null },
    ],
    thresholds: { dailySpendUsd: 0.5, debateWarnPct: 0.8, failStreak: 3, truncPer24h: 2, spikeFactor: 2, maxPushPerDay: 6 },
  };
}
