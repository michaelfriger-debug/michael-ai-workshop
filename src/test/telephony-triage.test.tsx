import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getTelOverview: vi.fn(), telMessageEdit: vi.fn(async () => ({ ok: true })), telDelete: vi.fn(async () => ({ ok: true })), telPendingAction: vi.fn(async () => ({ ok: true })),
  telDecide: vi.fn(), telSetSwitch: vi.fn(), telSaveConfig: vi.fn(), telDialRequest: vi.fn(), telDialConfirm: vi.fn(),
}));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api, isMockMode: () => false }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { TelephonyPage } from "@/routes/telephony";
import type { TelMessage } from "@/lib/api";

const msg = (o: Partial<TelMessage>): TelMessage => ({ id: "M?", callId: "", at: Date.now(), from: "", name: "דני", callback: "+972501234567", subject: "נושא", urgency: "normal", text: "", read: false, ...o });
const ov = (messages: TelMessage[], triage?: boolean) => ({
  enabled: true, provider: "sip", capabilities: { outbound: false },
  limits: { maxConcurrent: 1, callsPerDay: 20, maxCallSec: 300, monthlyBudgetUsd: 20, dialsPerDay: 5, retentionDays: 30 },
  usage: { day: "", month: "", callsToday: 0, dialsToday: 0, costMonthUsd: 0 },
  settings: { ownerNumber: "+972501111111", mayaNumber: "+97233333333", forwardingNumbers: [] as string[] },
  contacts: [], calls: [], messages, ...(triage === undefined ? {} : { triage: { enabled: triage } }),
});
const open = async (messages: TelMessage[], triage?: boolean) => {
  api.getTelOverview.mockResolvedValue(ov(messages, triage)); render(<TelephonyPage />);
  await screen.findByText("שירות הטלפון (SIP) פעיל"); fireEvent.click(screen.getByRole("tab", { name: /הודעות/ }));
};
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("messages with triage", () => {
  it("OFF or an older server: the list is the old one, every message shown, no categories, no edit, no spam area (even a spam-tagged one)", async () => {
    await open([msg({ id: "A", subject: "ישנה", urgency: "high" }), msg({ id: "B", subject: "שיווק", category: "spam" })]);
    expect(screen.getByText("ישנה")).toBeInTheDocument(); expect(screen.getByText("שיווק")).toBeInTheDocument();
    expect(screen.queryByTestId("cat-badge")).toBeNull(); expect(screen.queryByRole("button", { name: "ערוך סיווג" })).toBeNull(); expect(screen.queryByText(/ספאם \(/)).toBeNull();
    expect(screen.getByText("דחוף")).toBeInTheDocument();
  });
  it("ON: category and urgency are two separate badges; an urgent message is first; the action is shown; 'urgent' is not a category", async () => {
    await open([msg({ id: "A", subject: "שאלה", category: "work", urgency: "normal", action: "reply" }), msg({ id: "B", subject: "השרת נפל", category: "support", urgency: "high", action: "callback", triage: { urgSource: "content" } })], true);
    const items = within(screen.getByRole("list", { name: "הודעות" })).getAllByRole("listitem") as [HTMLElement, HTMLElement];
    expect(items[0]).toHaveTextContent("השרת נפל"); expect(items[0]).toHaveTextContent("תמיכה טכנית"); expect(items[0]).toHaveTextContent("דחיפות: דחוף"); expect(items[0]).toHaveTextContent("פעולה נדרשת: להתקשר חזרה");
    expect(items[1]).toHaveTextContent("עבודה"); expect(items[1]).toHaveTextContent("דחיפות: רגיל"); expect(items[1]).toHaveTextContent("פעולה נדרשת: להשיב בהודעה");
    expect(screen.getByText(/אינו הוכחה לזהות/)).toBeInTheDocument();
    fireEvent.click(within(items[0]).getByRole("button", { name: "ערוך סיווג" }));
    const opts = Array.from(within(items[0]).getByRole("combobox", { name: "קטגוריה" }).querySelectorAll("option")).map((o) => o.textContent);
    expect(opts).toEqual(["אישי", "עבודה", "תמיכה טכנית", "הודעה רגילה", "ספאם"]);
  });
  it("a bare claim is labelled as such (content did not confirm it); content-confirmed urgency is not", async () => {
    await open([msg({ id: "A", subject: "שאלה", urgency: "high", category: "message", triage: { urgSource: "claimed" } }), msg({ id: "B", subject: "שריפה", urgency: "high", category: "message", triage: { urgSource: "content" } })], true);
    expect(screen.getAllByText(/הצהיר שזה דחוף/)).toHaveLength(1);
  });
  it("spam sits in its own collapsed area, away from the main list; restoring sends category=message and nothing else", async () => {
    await open([msg({ id: "A", subject: "הודעה אמיתית", category: "message" }), msg({ id: "S", subject: "מבצע על הלוואות", category: "spam" })], true);
    const main = screen.getByRole("list", { name: "הודעות" }); expect(within(main).queryByText("מבצע על הלוואות")).toBeNull(); expect(within(main).getByText("הודעה אמיתית")).toBeInTheDocument();
    expect(screen.getByText(/ספאם \(1\) · ללא התראות/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "שחזר" }));
    await waitFor(() => expect(api.telMessageEdit).toHaveBeenCalledWith("S", { category: "message" })); expect(api.telMessageEdit).toHaveBeenCalledTimes(1); expect(api.telDelete).not.toHaveBeenCalled();
  });
  it("manual change: each select sends only its own field; 'back to automatic' appears only after a manual change and sends reset", async () => {
    await open([msg({ id: "A", subject: "ידנית", category: "work", urgency: "high", manual: { urgency: true } }), msg({ id: "B", subject: "אוטומטית", category: "work", urgency: "normal" })], true);
    const [a, b] = within(screen.getByRole("list", { name: "הודעות" })).getAllByRole("listitem") as [HTMLElement, HTMLElement];
    expect(a).toHaveTextContent("שונה ידנית"); expect(b).not.toHaveTextContent("שונה ידנית");
    fireEvent.click(within(b).getByRole("button", { name: "ערוך סיווג" })); expect(within(b).queryByRole("button", { name: "חזור לאוטומטי" })).toBeNull();
    fireEvent.change(within(b).getByRole("combobox", { name: "דחיפות" }), { target: { value: "high" } });
    await waitFor(() => expect(api.telMessageEdit).toHaveBeenCalledWith("B", { urgency: "high" }));
    fireEvent.click(within(a).getByRole("button", { name: "ערוך סיווג" })); fireEvent.click(within(a).getByRole("button", { name: "חזור לאוטומטי" }));
    await waitFor(() => expect(api.telMessageEdit).toHaveBeenCalledWith("A", { reset: true }));
  });
  it("delete still asks first (cancel deletes nothing) in the triage list and in the spam area", async () => {
    await open([msg({ id: "A", subject: "רגילה" }), msg({ id: "S", subject: "שיווק", category: "spam" })], true);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    for (const b of screen.getAllByRole("button", { name: "מחק הודעה" })) fireEvent.click(b);
    expect(confirm).toHaveBeenCalledTimes(2); expect(api.telDelete).not.toHaveBeenCalled();
    confirm.mockReturnValue(true); fireEvent.click(screen.getAllByRole("button", { name: "מחק הודעה" })[1]!);
    await waitFor(() => expect(api.telDelete).toHaveBeenCalledTimes(1));
  });
  it("legacy messages (no category) show as a regular message and stay editable", async () => {
    await open([msg({ id: "L", subject: "ישנה מאוד", urgency: "low" })], true);
    expect(screen.getByTestId("cat-badge")).toHaveTextContent("הודעה רגילה"); expect(screen.getByTestId("urg-badge")).toHaveTextContent("דחיפות: נמוך");
  });
});
