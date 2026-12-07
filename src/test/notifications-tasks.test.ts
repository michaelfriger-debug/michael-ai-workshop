import { describe, expect, it } from "vitest";
import { isTaskReminder } from "@/routes/notifications";

describe("task reminders in the notification center", () => {
  it("recognises task reminders by source or by the reminder title", () => {
    expect(isTaskReminder({ source: "tasks" as never, title: "x" })).toBe(true);
    expect(isTaskReminder({ source: "system", title: "⏰ תזכורת" })).toBe(true);
    expect(isTaskReminder({ source: "hermes", title: "⏰️ תזכורת" })).toBe(true);
  });
  it("leaves other notifications alone", () => {
    expect(isTaskReminder({ source: "video", title: "🎬 הסרטון מוכן" })).toBe(false);
    expect(isTaskReminder({ source: "hermes", title: "⏰ Hermes" })).toBe(false);
  });
});
