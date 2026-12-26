import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { israelLocalTime, parseReminder, reminderInstant, validateReminder } from "@/lib/hermesReminders";
import { findReminder, recheckReminder, reminderPrompt, saveReminder, schedulerHealth, SETTLE_MS } from "@/lib/hermesReminderSave";
import { HermesReminderCard } from "@/components/app/HermesReminderCard";
import type { ManagerJob } from "@/lib/api";
type Body = { name: string; schedule: string; prompt: string; deliver?: string };
const api = vi.hoisted(() => {
  class ApiError extends Error { constructor(m: string, public status?: number) { super(m); } }
  return { ApiError, demo: false, push: true, jobs: [] as unknown[], create: vi.fn(), list: vi.fn() };
});
vi.mock("@/lib/api", () => ({ ApiError: api.ApiError, isMockMode: () => api.demo, isPushEnabled: async () => api.push, createManagerJob: api.create, getManagerJobs: api.list }));
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
const job = (x: Partial<ManagerJob> = {}): ManagerJob => ({ id: "a1b2c3", name: "tasks-due", prompt: "", schedule: "every 5m", enabled: true, state: "scheduled", nextRunAt: new Date(Date.now() + 120_000).toISOString(), lastRunAt: new Date(Date.now() - 180_000).toISOString(), lastStatus: "ok", lastError: null, ...x });
/** What Hermes stores for a one-time job. */
const stored = (b: Body): ManagerJob => job({ id: "d4e5f6", name: b.name, prompt: b.prompt, schedule: "once at 2099-12-10 07:00", nextRunAt: b.schedule.replace(".000Z", "+00:00"), lastRunAt: null, lastStatus: null });
beforeEach(() => {
  api.demo = false; api.push = true; api.jobs = [job()];
  api.create.mockReset().mockImplementation(async (b: Body) => { api.jobs.push(stored(b)); });
  api.list.mockReset().mockImplementation(async () => ({ jobs: [...api.jobs] }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
const AT = "2099-12-10T09:00";
const card = (draft = { subject: "לבדוק", localTime: AT }) => { const f = { onCancel: vi.fn(), onSendToHermes: vi.fn(), onSaved: vi.fn() }; render(<HermesReminderCard draft={draft} {...f} />); return f; };
const confirm = () => fireEvent.click(screen.getByRole("button", { name: "קבע תזכורת" }));
const now = new Date("2026-12-09T21:15:00Z");
describe("Hermes reminder rules", () => {
  it("tomorrow at nine uses the Israel date", () => expect(parseReminder("תזכיר לי מחר ב-9 לבדוק את השרת", now)).toEqual({ subject: "לבדוק את השרת", localTime: "2026-12-10T09:00" }));
  it("relative hour crosses midnight in Israel", () => expect(parseReminder("תזכיר לי עוד שעה להוציא כביסה", now)).toEqual({ subject: "להוציא כביסה", localTime: "2026-12-10T00:15" }));
  it("half hour preserves the subject", () => expect(parseReminder("תזכיר לי עוד חצי שעה להתקשר", now)?.localTime).toBe("2026-12-09T23:45"));
  it("numeric minutes", () => expect(parseReminder("תזכיר לי עוד 15 דקות לבדוק", now)?.localTime).toBe("2026-12-09T23:30"));
  it("ambiguous times stay empty for explicit editing", () => expect(parseReminder("תזכיר לי בראשון בבוקר לקנות", now)?.localTime).toBe(""));
  it("time at the end of the sentence", () => {
    expect(parseReminder("תזכיר לי לשים לטעינה מכונת גילוח היום ב-23:30", now)).toEqual({ subject: "לשים לטעינה מכונת גילוח", localTime: "2026-12-09T23:30" });
    expect(parseReminder("תזכיר לי להתקשר לדנה מחר בשעה 18:00", now)).toEqual({ subject: "להתקשר לדנה", localTime: "2026-12-10T18:00" });
  });
  it("questions and repeating requests go to Hermes, not to the card", () => {
    for (const t of ["תזכיר לי מה סיכמנו אתמול", "תזכיר לי איך קוראים לשכן?", "הרמס, תזכיר לי מתי הפגישה", "תזכיר לי על מה דיברנו", "תזכיר לי כל יום ב-8 לשתות מים", "תזכיר לי לקחת כדור כל בוקר", "תזכיר לי מדי שבוע לגבות"]) expect(parseReminder(t, now), t).toBeNull();
    for (const t of ["תזכיר לי מחר ב-9 לשלוח מייל", "תזכיר לי מחר ב-9 לקנות את כל המצרכים", "תזכיר לי מחר ב-9 לברר מה המחיר"]) expect(parseReminder(t, now)?.localTime, t).toBe("2026-12-10T09:00");
  });
  it("normal messages are not intercepted", () => expect(parseReminder("מה נשאר לי פתוח?", now)).toBeNull());
  it("winter and summer map to correct UTC offsets", () => {
    expect(reminderInstant("2026-12-10T09:00")?.toISOString()).toBe("2026-12-10T07:00:00.000Z");
    expect(reminderInstant("2026-07-10T09:00")?.toISOString()).toBe("2026-07-10T06:00:00.000Z");
    expect(israelLocalTime(new Date("2026-07-10T06:00Z"))).toBe("2026-07-10T09:00");
  });
  it("rejects invalid dates and daylight-saving gaps", () => {
    expect(reminderInstant("2026-02-30T09:00")).toBeNull();
    expect(reminderInstant("2026-03-27T02:30")).toBeNull();
    expect(reminderInstant("2026-12-10T25:00")).toBeNull();
  });
  it("rejects past reminders and empty subjects", () => {
    expect(validateReminder("בדיקה", "2026-12-09T22:00", now)).toBe("בחר מועד עתידי לתזכורת.");
    expect(validateReminder("ל…", "2026-12-10T09:00", now)).toBe("כתוב מה להזכיר.");
  });
  it("both clock changes of 2027: the skipped hour is refused, the repeated hour is one fixed moment", () => {
    expect(reminderInstant("2027-03-26T02:30")).toBeNull();
    expect(reminderInstant("2027-03-26T01:59")?.toISOString()).toBe("2027-03-25T23:59:00.000Z");
    expect(reminderInstant("2027-03-26T03:00")?.toISOString()).toBe("2027-03-26T00:00:00.000Z");
    expect(reminderInstant("2027-10-31T01:30")?.toISOString()).toBe("2027-10-30T22:30:00.000Z");
    expect(reminderInstant("2027-10-31T02:00")?.toISOString()).toBe("2027-10-31T00:00:00.000Z");
  });
});

describe("saving a reminder", () => {
  it("is confirmed only after it is read back from the job list", async () => {
    const r = await saveReminder("  לבדוק   שרת ", AT);
    expect(r).toMatchObject({ kind: "saved", scheduler: "running", job: { id: "d4e5f6" } });
    expect(api.create).toHaveBeenCalledWith({ name: "תזכורת: לבדוק שרת", schedule: "2099-12-10T07:00:00.000Z", prompt: reminderPrompt("לבדוק שרת"), deliver: "local" });
  });
  it("the server says ok but Hermes did not save: not confirmed", async () => {
    api.create.mockResolvedValue(undefined);
    expect(await saveReminder("לבדוק", AT)).toMatchObject({ kind: "failed", message: expect.stringContaining("לא נקבעה") });
  });
  it("saved with another time, or disabled: not confirmed", async () => {
    api.create.mockImplementation(async (b: Body) => { api.jobs.push({ ...stored(b), nextRunAt: "2099-12-10T09:00:00+00:00" }, { ...stored(b), enabled: false }); });
    expect((await saveReminder("לבדוק", AT)).kind).toBe("failed");
  });
  it("the same reminder is never created twice: again, in parallel, and when made in another way", async () => {
    await Promise.all([saveReminder("לבדוק", AT), saveReminder("לבדוק ", AT)]).then((r) => expect(r.map((x) => x.kind)).toContain("saved"));
    const n = api.create.mock.calls.length;
    expect((await saveReminder("לבדוק", AT)).kind).toBe("exists");
    expect(api.create).toHaveBeenCalledTimes(n);
    api.jobs = [job(), job({ name: "לבדוק", prompt: "אחר", nextRunAt: "2099-12-10T09:00:20+02:00" })];
    expect((await saveReminder("לבדוק", AT)).kind).toBe("exists");
  });
  it("another subject or another time is another reminder, also when long subjects start the same", async () => {
    const long = "א".repeat(120);
    await saveReminder(long + "1", AT); await saveReminder(long + "2", AT); await saveReminder(long + "2", "2099-12-10T09:01");
    expect(api.create).toHaveBeenCalledTimes(3);
  });
  it("list unavailable or time passed: nothing is sent", async () => {
    expect((await saveReminder("לבדוק", "2020-01-01T09:00")).kind).toBe("failed");
    api.list.mockRejectedValue(new api.ApiError("x"));
    expect((await saveReminder("לבדוק", AT)).kind).toBe("failed");
    expect(api.create).not.toHaveBeenCalled();
  });
  it("a scheduler that does not run its jobs: the reminder is not set", async () => {
    api.jobs = [job({ nextRunAt: new Date(Date.now() - 6 * 60_000).toISOString() })];
    expect(await saveReminder("לבדוק", AT)).toMatchObject({ kind: "failed", message: expect.stringContaining("לא פעיל") });
    expect(api.create).not.toHaveBeenCalled();
    expect(schedulerHealth([])).toBe("unknown");
    expect(schedulerHealth([job({ lastRunAt: new Date(Date.now() - 3600_000).toISOString() })])).toBe("unknown");
  });
  it("connection lost after sending: found in the list = saved, not found = uncertain, and only later a failure", async () => {
    api.create.mockImplementationOnce(async (b: Body) => { api.jobs.push(stored(b)); throw new api.ApiError("timeout", 408); });
    expect((await saveReminder("לבדוק", AT)).kind).toBe("saved");
    api.create.mockRejectedValueOnce(new api.ApiError("אין חיבור"));
    const r = await saveReminder("אחר", AT); expect(r.kind).toBe("uncertain");
    const n = api.create.mock.calls.length;
    expect((await recheckReminder("אחר", AT, Date.now())).kind).toBe("uncertain");
    expect((await recheckReminder("אחר", AT, Date.now() - SETTLE_MS)).kind).toBe("failed");
    expect(api.create).toHaveBeenCalledTimes(n);
  }, 15_000);
  it("finds the job by minute, whatever the zone of the stored time", () => {
    const at = reminderInstant(AT)!, b = { name: "תזכורת: לבדוק", prompt: "", nextRunAt: "2099-12-10T09:00:00+02:00" };
    expect(findReminder([job(b)], "לבדוק", at)).toBeTruthy();
    expect(findReminder([job({ ...b, nextRunAt: "2099-12-10T09:01:00+02:00" })], "לבדוק", at)).toBeUndefined();
    expect(findReminder([job({ ...b, enabled: false })], "לבדוק", at)).toBeUndefined();
  });
});

describe("the reminder card", () => {
  it("creates nothing until confirmed; a double click creates one; the text separates saving from delivery", async () => {
    const f = card(); expect(api.list).not.toHaveBeenCalled();
    confirm(); fireEvent.click(screen.getByRole("button", { name: /שומר/ }));
    await waitFor(() => expect(f.onSaved).toHaveBeenCalledOnce());
    expect(api.create).toHaveBeenCalledOnce();
    const text = f.onSaved.mock.calls[0]![0] as string;
    expect(text).toContain("נשמרה במתזמן"); expect(text).toMatch(/10\.12\.2099.*09:00/); expect(text).toContain("אינה אישור שההתראה תגיע");
  });
  it("push off on this device is said plainly", async () => {
    api.push = false; const f = card(); confirm();
    await waitFor(() => expect(f.onSaved).toHaveBeenCalledWith(expect.stringContaining("Push לא פעיל במכשיר הזה")));
  });
  it("while the server has not answered there is no confirmation", async () => {
    let done!: () => void; api.create.mockImplementation((b: Body) => new Promise<void>((r) => { done = () => { api.jobs.push(stored(b)); r(); }; }));
    const f = card(); confirm(); await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(f.onSaved).not.toHaveBeenCalled(); expect(screen.queryByRole("status")).toBeNull();
    await act(async () => { done(); }); await waitFor(() => expect(f.onSaved).toHaveBeenCalledOnce());
  });
  it("a refused reminder stays an editable draft with the reason", async () => {
    api.create.mockResolvedValue(undefined); const f = card(); confirm();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("לא נקבעה"), { timeout: 4000 });
    expect(f.onSaved).not.toHaveBeenCalled(); expect(screen.getByRole("button", { name: "קבע תזכורת" })).toBeEnabled();
  });
  it("an uncertain result offers only a check, never another create", async () => {
    api.create.mockRejectedValue(new api.ApiError("timeout", 408)); const f = card(); confirm();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("למנוע כפילות"), { timeout: 6000 });
    expect(screen.queryByRole("button", { name: "קבע תזכורת" })).toBeNull();
    const b = api.create.mock.calls[0]![0] as Body; api.jobs.push(stored(b));
    fireEvent.click(screen.getByRole("button", { name: "בדוק שוב" }));
    await waitFor(() => expect(f.onSaved).toHaveBeenCalledOnce()); expect(api.create).toHaveBeenCalledOnce();
  }, 10_000);
  it("a card is never a dead end: no time recognized, it can be sent to Hermes or cancelled", () => {
    const f = card({ subject: "בדיקה", localTime: "" }); confirm();
    expect(screen.getByRole("alert")).toHaveTextContent("בחר תאריך ושעה תקינים"); expect(api.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "שלח ל־Hermes במקום" })); expect(f.onSendToHermes).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "בטל טיוטה" })); expect(f.onCancel).toHaveBeenCalledOnce();
  });
  it("demo mode says that nothing real is sent", async () => {
    api.demo = true; const f = card(); fireEvent.click(screen.getByRole("button", { name: "אשר תזכורת בהדגמה" }));
    await waitFor(() => expect(f.onSaved).toHaveBeenCalledWith(expect.stringContaining("הדגמה בלבד")));
  });
});
