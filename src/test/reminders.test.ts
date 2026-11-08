import { describe, expect, it } from "vitest";
import { parseReminder, reminderJob, type ParsedReminder } from "@/lib/reminders";

const NOW = new Date("2026-11-08T19:42:00.000Z"); // 21:42 in Israel

function ready(text: string): ParsedReminder {
  const result = parseReminder(text, NOW);
  if (result.kind !== "ready") throw new Error(`Expected a reminder, received ${result.kind}`);
  return result.reminder;
}

describe("Hebrew Hermes reminders", () => {
  it("does not intercept ordinary chat", () => {
    expect(parseReminder("מה השעה?", NOW)).toEqual({ kind: "none" });
  });

  it("creates a one-shot tomorrow at 10:00 Israel time", () => {
    const r = ready("תזכיר לי מחר ב-10:00 לשים את מברשת השיניים לטעינה");
    expect(r.schedule).toBe("2026-11-09T08:00:00.000Z");
    expect(r.task).toBe("לשים את מברשת השיניים לטעינה");
  });

  it("creates a relative reminder in 45 minutes", () => {
    expect(ready("תתריע לי בעוד 45 דקות לבדוק את התנור").schedule).toBe("2026-11-08T20:27:00.000Z");
  });

  it("understands half an hour without a number", () => {
    expect(ready("תזכיר לי בעוד חצי שעה לצאת").schedule).toBe("2026-11-08T20:12:00.000Z");
  });

  it("creates a daily cron at 07:30", () => {
    const r = ready("תזכיר לי כל יום ב-07:30 לשתות מים");
    expect(r.schedule).toBe("30 7 * * *");
    expect(r.runAt).toBeNull();
  });

  it("uses the existing local notification delivery", () => {
    expect(reminderJob(ready("תזכיר לי בעוד שעה לצאת")).deliver).toBe("local");
  });

  it("rejects a time that already passed today", () => {
    const r = parseReminder("תזכיר לי היום ב-10:00 לצאת", NOW);
    expect(r.kind).toBe("clarify");
  });

  it("moves an unspecified past hour to tomorrow", () => {
    expect(ready("תזכיר לי ב-10:00 לצאת").schedule).toBe("2026-11-09T08:00:00.000Z");
  });

  it("asks for an exact time instead of guessing 'tomorrow morning'", () => {
    expect(parseReminder("תזכיר לי מחר בבוקר לצאת", NOW).kind).toBe("clarify");
  });

  it("asks for the reminder content when it is missing", () => {
    expect(parseReminder("תזכיר לי מחר ב-10:00", NOW).kind).toBe("clarify");
  });
});
