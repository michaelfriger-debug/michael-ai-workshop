import { ApiError, createManagerJob, getManagerJobs, type ManagerJob } from "./api";
import { REMINDER_TIMEZONE, reminderInstant, validateReminder } from "./hermesReminders";

// Saving a one-time reminder in the Hermes scheduler, through the routes that the "מנהל" screen uses.
// The create route answers "ok" even when Hermes refused the job (its command exits with 0), so the answer is never proof:
// a reminder counts as saved only when it is read back from the job list, enabled, for the exact requested minute.

export type SchedulerHealth = "running" | "stopped" | "unknown";
export type SaveResult =
  | { kind: "saved" | "exists"; job: ManagerJob; scheduler: SchedulerHealth }
  | { kind: "failed"; message: string }
  | { kind: "uncertain"; startedAt: number };

/** The server kills the create command after 60 s, so after this a missing job will not appear any more. */
export const SETTLE_MS = 70_000;
const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const minute = (iso: string | null) => (iso ? Math.floor(Date.parse(iso) / 60_000) : NaN);

export const reminderName = (subject: string) => `תזכורת: ${norm(subject)}`.slice(0, 100).trim();
export const reminderPrompt = (subject: string) => `שלח למיכאל את התזכורת הבאה בדיוק כפי שהיא, בעברית. אל תבצע אותה, אל תפעיל כלים ואל תוסיף מידע: ⏰ ${norm(subject)}`;

export function findReminder(jobs: ManagerJob[], subject: string, at: Date): ManagerJob | undefined {
  const want = Math.floor(at.getTime() / 60_000), s = norm(subject), full = `תזכורת: ${s}`;
  return jobs.find((j) => j.enabled && minute(j.nextRunAt) === want
    && (norm(j.prompt) === norm(reminderPrompt(s)) || norm(j.name) === s || (full.length <= 100 && norm(j.name) === full)));
}

/** Evidence from the list itself: an enabled job that is minutes overdue means nobody runs the jobs; a recent run means somebody does. */
export function schedulerHealth(jobs: ManagerJob[], now = Date.now()): SchedulerHealth {
  if (jobs.some((j) => j.enabled && j.nextRunAt && now - Date.parse(j.nextRunAt) > 5 * 60_000)) return "stopped";
  return jobs.some((j) => j.lastRunAt && now - Date.parse(j.lastRunAt) < 15 * 60_000) ? "running" : "unknown";
}

export function israelText(iso: string): string {
  return new Intl.DateTimeFormat("he-IL", { timeZone: REMINDER_TIMEZONE, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** One save at a time, also between tabs of this browser. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? locks.request("hermes-reminder-save", fn) as Promise<T> : fn();
}

export function saveReminder(subject: string, localTime: string): Promise<SaveResult> {
  return exclusive(async () => {
    const invalid = validateReminder(subject, localTime);
    if (invalid) return { kind: "failed", message: invalid };
    const at = reminderInstant(localTime)!;
    let before: ManagerJob[];
    try { before = (await getManagerJobs()).jobs; }
    catch { return { kind: "failed", message: "לא הצלחתי לקרוא את רשימת המשימות של Hermes. לא נשלח דבר, אפשר לנסות שוב." }; }
    const existing = findReminder(before, subject, at), health = schedulerHealth(before);
    if (health === "stopped") return { kind: "failed", message: "המתזמן של Hermes לא פעיל כרגע: יש משימות שעבר זמנן ולא רצו. התזכורת לא נקבעה." };
    if (existing) return { kind: "exists", job: existing, scheduler: health };

    const startedAt = Date.now();
    let error: unknown = null;
    try { await createManagerJob({ name: reminderName(subject), schedule: at.toISOString(), prompt: reminderPrompt(subject), deliver: "local" }); }
    catch (e) { error = e; }
    const status = error instanceof ApiError ? error.status : undefined;
    const answered = !error || status === 400 || status === 500; // the server finished; otherwise it may still be working
    for (const delay of [0, 1000, 2500]) {
      if (delay) await wait(delay);
      let jobs: ManagerJob[];
      try { jobs = (await getManagerJobs()).jobs; } catch { continue; }
      const job = findReminder(jobs, subject, at);
      if (job) return { kind: "saved", job, scheduler: schedulerHealth(jobs) };
      if (answered && delay) return { kind: "failed", message: "Hermes לא שמר את התזכורת. היא לא נקבעה. בדוק את הנוסח והמועד ונסה שוב." };
    }
    return { kind: "uncertain", startedAt };
  });
}

/** After an uncertain save: reads only, never creates. */
export async function recheckReminder(subject: string, localTime: string, startedAt: number): Promise<SaveResult> {
  const at = reminderInstant(localTime);
  if (!at) return { kind: "uncertain", startedAt };
  try {
    const { jobs } = await getManagerJobs(), job = findReminder(jobs, subject, at);
    if (job) return { kind: "saved", job, scheduler: schedulerHealth(jobs) };
    if (Date.now() - startedAt >= SETTLE_MS) return { kind: "failed", message: "בדקתי ברשימה: התזכורת לא נשמרה. אפשר לנסות שוב." };
  } catch { /* still unknown */ }
  return { kind: "uncertain", startedAt };
}

export function savedText(subject: string, r: Extract<SaveResult, { job: ManagerJob }>, push: boolean): string {
  return [
    `⏰ ${r.kind === "exists" ? "התזכורת הזאת כבר שמורה במתזמן של Hermes, ולא יצרתי אותה שוב" : "התזכורת נשמרה במתזמן של Hermes"}: ${norm(subject)}`,
    `מועד: ${israelText(r.job.nextRunAt!)} (שעון ישראל). היא תופעל עד כ-2 דקות אחרי המועד.`,
    r.scheduler === "running" ? "" : "שים לב: לא הצלחתי לאמת שהמתזמן פעיל כרגע.",
    push ? "מסירה: Push פעיל במכשיר הזה. השמירה עצמה אינה אישור שההתראה תגיע." : "שים לב: Push לא פעיל במכשיר הזה. כאן ההתראה תופיע רק בתוך האתר. אפשר להפעיל Push בהגדרות.",
  ].filter(Boolean).join("\n");
}
