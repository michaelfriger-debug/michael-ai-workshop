export interface ReminderDraft { subject: string; localTime: string }
export const REMINDER_TIMEZONE = "Asia/Jerusalem";

/** A wall-clock value for the form, independent of the device timezone. */
export function israelLocalTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: REMINDER_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (name: string) => parts.find((p) => p.type === name)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Reject invalid dates and DST gaps rather than silently shifting the requested time. */
export function reminderInstant(local: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const nominal = Date.parse(`${local}:00Z`);
  if (!Number.isFinite(nominal)) return null;
  for (const offset of [3, 2]) {
    const candidate = new Date(nominal - offset * 3600_000);
    if (israelLocalTime(candidate) === local) return candidate;
  }
  return null;
}

/** "מחר", "9", "30" -> the Israel wall clock, or "" when that time does not exist. */
function dayValue(word: string, hour: string, min: string | undefined, now: Date): string {
  const date = new Date(`${israelLocalTime(now).slice(0, 10)}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + (word === "מחר" ? 1 : word === "מחרתיים" ? 2 : 0));
  const value = `${date.toISOString().slice(0, 10)}T${hour.padStart(2, "0")}:${min ?? "00"}`;
  return reminderInstant(value) ? value : "";
}
// Questions ("תזכיר לי מה סיכמנו") and repeating requests are not one-time reminders: they go to Hermes like any other message.
const NOT_ONE_TIME = /^(?:(?:על\s+)?מה|מי|איך|איפה|היכן|מתי|למה|מדוע|כמה|איזה|איזו|אילו|האם|את\s+מה)(?=[\s?]|$)|(?:^|\s)(?:כל\s+(?:יום|בוקר|ערב|לילה|שבוע|חודש|שעה|שנה|\d+|ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת)|מדי\s|בכל\s+(?:יום|בוקר|ערב|שבוע|חודש|שעה))/u;

/** Conservative recognition: incomplete requests open an editable draft, never a guessed schedule. */
export function parseReminder(text: string, now = new Date()): ReminderDraft | null {
  const match = /^(?:הרמס[,،]?\s*)?תזכיר(?:י)?\s+לי\s+(.+)$/u.exec(text.trim());
  if (!match?.[1]) return null;
  let subject = match[1];
  if (NOT_ONE_TIME.test(subject)) return null;
  let localTime = "";
  const relative = /^עוד\s+(חצי שעה|שעה|שעתיים|\d+\s*(?:דקות|שעות))\s+(.+)$/u.exec(subject);
  if (relative?.[1] && relative[2]) {
    const amount = relative[1];
    const minutes = amount === "חצי שעה" ? 30 : amount === "שעה" ? 60 : amount === "שעתיים" ? 120 : Number.parseInt(amount) * (amount.includes("שעות") ? 60 : 1);
    localTime = israelLocalTime(new Date(now.getTime() + minutes * 60_000));
    subject = relative[2];
  } else {
    const day = /^(היום|מחר|מחרתיים)\s+(?:בשעה\s*|ב[-־]?\s*)(\d{1,2})(?::(\d{2}))?\s+(.+)$/u.exec(subject);
    if (day?.[1] && day[2] && day[4]) {
      localTime = dayValue(day[1], day[2], day[3], now);
      subject = day[4];
    } else {
      // The same, with the time at the end: "להתקשר לדנה מחר ב-18:00"
      const end = /^(.+?)\s+(היום|מחר|מחרתיים)\s+(?:בשעה\s*|ב[-־]?\s*)(\d{1,2})(?::(\d{2}))?[.!]?$/u.exec(subject);
      if (end?.[1] && end[2] && end[3]) { const value = dayValue(end[2], end[3], end[4], now); if (value) { localTime = value; subject = end[1]; } }
    }
  }
  return { subject: subject.trim(), localTime };
}

export function validateReminder(subject: string, local: string, now = new Date()): string | null {
  if (!subject.trim() || /^[ל…\.\s]+$/u.test(subject)) return "כתוב מה להזכיר.";
  const instant = reminderInstant(local);
  if (!instant) return "בחר תאריך ושעה תקינים לפי שעון ישראל.";
  if (instant.getTime() <= now.getTime()) return "בחר מועד עתידי לתזכורת.";
  return null;
}