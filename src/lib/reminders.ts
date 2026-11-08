const ISRAEL_TZ = "Asia/Jerusalem";

const START = /(?:^|\s)(?:תזכיר(?:י)?\s+לי|תתריע(?:י)?\s+לי|תעיר(?:י)?\s+לי|קבע(?:י)?\s+תזכורת|צור(?:י)?\s+תזכורת)/;
const RELATIVE = /בעוד\s+(?:(\d+)\s+)?(דקה|דקות|שעה|שעות|שעתיים|יום|ימים|שבוע|שבועות)|בעוד\s+(חצי|רבע)\s+שעה/;
const EVERY_INTERVAL = /כל\s+(?:(\d+)\s+)?(שעה|שעות|דקה|דקות)/;
const EVERY_DAY = /כל\s+(?:יום|בוקר|ערב)/;
const DAY = /מחרתיים|מחר|היום/;
const CLOCK = /(?:ב\s*-?\s*|בשעה\s+)?([01]?\d|2[0-3]):([0-5]\d)/;
const SHORT_CLOCK = /ב\s*-?\s*([01]?\d|2[0-3])(?=\s|$|[.,!?])/;
const DAY_PART = /בבוקר|בערב/;

export interface ParsedReminder {
  task: string;
  /** Hermes cron syntax: an ISO one-shot, an "every" phrase, or a five-field cron expression. */
  schedule: string;
  runAt: Date | null;
  when: string;
}

export type ReminderParseResult =
  | { kind: "none" }
  | { kind: "clarify"; message: string }
  | { kind: "ready"; reminder: ParsedReminder };

interface IsraelParts { year: number; month: number; day: number; hour: number; minute: number }

function israelParts(date: Date): IsraelParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ISRAEL_TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

function wallClockAsUtc(p: IsraelParts): number {
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}

function israelOffset(timestamp: number): number {
  const date = new Date(timestamp);
  date.setMilliseconds(0);
  return wallClockAsUtc(israelParts(date)) - date.getTime();
}

/** Converts an Israel wall-clock time to an instant, including DST transitions. */
function fromIsraelWallClock(p: IsraelParts): Date {
  const desired = wallClockAsUtc(p);
  let timestamp = desired - israelOffset(desired);
  timestamp = desired - israelOffset(timestamp);
  return new Date(timestamp);
}

function addCalendarDays(p: IsraelParts, days: number): IsraelParts {
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return { ...p, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function cleanTask(text: string): string {
  return text
    .replace(START, " ")
    .replace(RELATIVE, " ")
    .replace(EVERY_INTERVAL, " ")
    .replace(EVERY_DAY, " ")
    .replace(DAY, " ")
    .replace(CLOCK, " ")
    .replace(SHORT_CLOCK, " ")
    .replace(DAY_PART, " ")
    .replace(/\s+/g, " ")
    .replace(/^\s*(?:בשעה|על|ש)\s+/, "")
    .replace(/^[\s,;:.-]+|[\s,;:-]+$/g, "")
    .trim();
}

function clarify(message = "לא זיהיתי מועד מדויק. כתוב למשל: „תזכיר לי מחר ב־10:00 לחדש ביטוח” או „תזכיר לי בעוד 45 דקות לבדוק את התנור”."): ReminderParseResult {
  return { kind: "clarify", message };
}

function formatWhen(date: Date): string {
  return new Intl.DateTimeFormat("he-IL", {
    timeZone: ISRAEL_TZ, weekday: "long", day: "numeric", month: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(date);
}

/** Parses explicit Hebrew reminder requests. Ordinary chat messages return { kind: "none" }. */
export function parseReminder(text: string, now = new Date()): ReminderParseResult {
  const source = text.trim();
  if (!START.test(source)) return { kind: "none" };

  const task = cleanTask(source);
  if (!task) return { kind: "clarify", message: "מה לכתוב בתזכורת? למשל: „תזכיר לי מחר ב־10:00 לחדש ביטוח”." };

  const relative = RELATIVE.exec(source);
  if (relative) {
    const amountWord = relative[3];
    const unit = relative[2] ?? "שעה";
    const amount = amountWord === "חצי" ? 0.5 : amountWord === "רבע" ? 0.25 : Number(relative[1] ?? (unit === "שעתיים" ? 2 : 1));
    const minutes = /דקה|דקות/.test(unit) ? amount : /יום|ימים/.test(unit) ? amount * 1440 : /שבוע|שבועות/.test(unit) ? amount * 10080 : amount * 60;
    const runAt = new Date(now.getTime() + minutes * 60_000);
    return { kind: "ready", reminder: { task, schedule: runAt.toISOString(), runAt, when: formatWhen(runAt) } };
  }

  const interval = EVERY_INTERVAL.exec(source);
  if (interval) {
    const amount = Number(interval[1] ?? 1);
    const unit = /דקה|דקות/.test(interval[2]!) ? "m" : "h";
    return { kind: "ready", reminder: { task, schedule: `every ${amount}${unit}`, runAt: null, when: interval[0] } };
  }

  const daily = EVERY_DAY.test(source);
  const clock = CLOCK.exec(source);
  const shortClock = SHORT_CLOCK.exec(source);
  const time = clock ?? shortClock;
  if (!time) return clarify();

  let hour = Number(time[1]);
  const minute = Number(time[2] ?? 0);
  if (/בערב/.test(source) && hour < 12) hour += 12;
  if (daily) {
    const hh = String(hour).padStart(2, "0");
    const mm = String(minute).padStart(2, "0");
    return { kind: "ready", reminder: { task, schedule: `${minute} ${hour} * * *`, runAt: null, when: `כל יום ב־${hh}:${mm}` } };
  }

  const day = DAY.exec(source)?.[0];
  const current = israelParts(now);
  const days = day === "מחר" ? 1 : day === "מחרתיים" ? 2 : 0;
  const target = { ...addCalendarDays(current, days), hour, minute };
  let runAt = fromIsraelWallClock(target);
  if (runAt.getTime() <= now.getTime()) {
    if (day === "היום") return { kind: "clarify", message: "השעה הזו כבר עברה היום. כתוב „מחר” או בחר שעה מאוחרת יותר." };
    if (!day) runAt = fromIsraelWallClock(addCalendarDays(target, 1));
  }
  return { kind: "ready", reminder: { task, schedule: runAt.toISOString(), runAt, when: formatWhen(runAt) } };
}

export function reminderJob(reminder: ParsedReminder): { name: string; schedule: string; prompt: string; deliver: string } {
  return {
    name: `תזכורת: ${reminder.task}`.slice(0, 100),
    schedule: reminder.schedule,
    prompt: `שלח למיכאל את התזכורת הבאה בעברית, בקצרה ובלי להוסיף מידע שלא התבקש: ${reminder.task}`,
    deliver: "local",
  };
}
