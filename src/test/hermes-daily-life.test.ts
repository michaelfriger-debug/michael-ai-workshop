import { describe, expect, it } from "vitest";
import { DAILY_HABITS, currentChecks, dailyKey, dailySummary, toggleDailyHabit } from "@/lib/hermesDailyLife";

describe("temporary Hermes daily habits", () => {
  it("provides the four requested habits", () => {
    expect(DAILY_HABITS.map((habit) => habit.id)).toEqual(["exercise", "water", "reading", "vitamins"]);
  });
  it("clears checks at midnight in Israel", () => {
    const before = new Date("2026-11-24T21:59:59Z");
    const after = new Date("2026-11-24T22:00:00Z");
    const state = toggleDailyHabit({ day: dailyKey(before), checked: [] }, "water", before);
    expect(currentChecks(state, before).checked).toEqual(["water"]);
    expect(currentChecks(state, after)).toEqual({ day: dailyKey(after), checked: [] });
  });
  it("allows undoing a daily check", () => {
    const now = new Date("2026-11-24T08:00:00Z");
    const state = toggleDailyHabit({ day: dailyKey(now), checked: [] }, "exercise", now);
    expect(state.checked).toEqual(["exercise"]);
    expect(toggleDailyHabit(state, "exercise", now).checked).toEqual([]);
  });
  it("summaries never change unfinished tasks or check states", () => {
    const lists = [{ id: "tasks", name: "משימות", items: [{ id: "1", text: "מוסך", done: false }] }];
    const state = { day: "2026-11-24", checked: ["reading"] };
    dailySummary("morning", lists, state);
    dailySummary("evening", lists, state);
    expect(lists[0]?.items[0]?.done).toBe(false);
    expect(state.checked).toEqual(["reading"]);
  });
});