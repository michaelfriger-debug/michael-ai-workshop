import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { israelLocalTime, parseReminder, reminderInstant, validateReminder } from "@/lib/hermesReminders";
import { HermesReminderCard } from "@/components/app/HermesReminderCard";
const api = vi.hoisted(() => ({ demo: true, create: vi.fn(async () => {}) }));
vi.mock("@/lib/api", () => ({ isMockMode: () => api.demo, createManagerJob: api.create }));
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
afterEach(() => { cleanup(); vi.clearAllMocks(); api.demo = true; });
const now = new Date("2026-12-09T21:15:00Z");
describe("Hermes reminder rules", () => {
  it("tomorrow at nine uses the Israel date", () => expect(parseReminder("תזכיר לי מחר ב-9 לבדוק את השרת", now)).toEqual({ subject: "לבדוק את השרת", localTime: "2026-12-10T09:00" }));
  it("relative hour crosses midnight in Israel", () => expect(parseReminder("תזכיר לי עוד שעה להוציא כביסה", now)).toEqual({ subject: "להוציא כביסה", localTime: "2026-12-10T00:15" }));
  it("half hour preserves the subject", () => expect(parseReminder("תזכיר לי עוד חצי שעה להתקשר", now)?.localTime).toBe("2026-12-09T23:45"));
  it("numeric minutes", () => expect(parseReminder("תזכיר לי עוד 15 דקות לבדוק", now)?.localTime).toBe("2026-12-09T23:30"));
  it("ambiguous times stay empty for explicit editing", () => expect(parseReminder("תזכיר לי בראשון בבוקר לקנות", now)?.localTime).toBe(""));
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
  it("does not submit until confirmed and prevents duplicate clicks", async () => {
    render(<HermesReminderCard draft={{ subject: "לבדוק", localTime: "2099-12-10T09:00" }} onCancel={() => {}} />);
    expect(api.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("יעד התזכורת"), { target: { value: "telegram" } });
    const confirm = screen.getByRole("button", { name: "אשר תזכורת בהדגמה" });
    fireEvent.click(confirm); fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create).toHaveBeenCalledWith({ name: "לבדוק", schedule: "2099-12-10T07:00:00.000Z", prompt: "הזכר למיכאל: לבדוק", deliver: "telegram" });
  });
  it("incomplete draft cannot submit", () => {
    render(<HermesReminderCard draft={{ subject: "בדיקה", localTime: "" }} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "אשר תזכורת בהדגמה" }));
    expect(screen.getByRole("alert")).toHaveTextContent("בחר תאריך ושעה תקינים");
    expect(api.create).not.toHaveBeenCalled();
  });
  it("real host cannot submit an unverified schedule", () => {
    api.demo = false;
    const cancel = vi.fn();
    render(<HermesReminderCard draft={{ subject: "בדיקה", localTime: "2099-12-10T09:00" }} onCancel={cancel} />);
    expect(screen.getByRole("button", { name: "קבע תזכורת — ממתין לחיבור" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "בטל טיוטה" }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(api.create).not.toHaveBeenCalled();
  });
  it("an uncertain result never offers automatic retry", async () => {
    api.create.mockRejectedValueOnce(new Error("timeout"));
    render(<HermesReminderCard draft={{ subject: "בדיקה", localTime: "2099-12-10T09:00" }} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "אשר תזכורת בהדגמה" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("למנוע כפילות"));
    expect(screen.getByRole("button", { name: "אשר תזכורת בהדגמה" })).toBeDisabled();
    expect(api.create).toHaveBeenCalledOnce();
  });
});
