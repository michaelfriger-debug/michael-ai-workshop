import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<typeof import("@tanstack/react-router")>()), Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getTelOverview: vi.fn(), telDecide: vi.fn(async () => ({ ok: true, state: "approved" })), telSetSwitch: vi.fn(async () => ({ ok: true, enabled: true })),
  telSaveConfig: vi.fn(async () => ({ ok: true })), telDialRequest: vi.fn(), telDialParse: vi.fn(), getTelOutbound: vi.fn(async () => ({ enabled: true, calls: [], retentionDays: 30 })), telSetOutSwitch: vi.fn(async () => ({ ok: true, enabled: true })), telDialConfirm: vi.fn(async () => ({ ok: true, call_id: "X" })), telDelete: vi.fn(async () => ({ ok: true })), telPendingAction: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api, isMockMode: () => false }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { ApiError } from "@/lib/api";
import { TelephonyPage } from "@/routes/telephony";
import { toast } from "sonner";

const base = () => ({
  enabled: true, provider: "mock", capabilities: { serverTransfer: true, outbound: true },
  limits: { maxConcurrent: 1, callsPerDay: 20, maxCallSec: 300, monthlyBudgetUsd: 20, dialsPerDay: 5, retentionDays: 30 },
  usage: { day: "", month: "", callsToday: 1, dialsToday: 0, costMonthUsd: 0.1 },
  settings: { ownerNumber: "+972501111111", mayaNumber: "+97233333333", forwardingNumbers: [] as string[] },
  contacts: [{ number: "+972502222222", name: "אמא", kind: "vip" as const }],
  calls: [
    { id: "CA1", from: "+972504444444", to: "+97233333333", kind: "unknown", name: "דני", reason: "פגישה", state: "awaiting_owner", startedAt: Date.now(), durationSec: 0, costUsd: 0, summary: "", decision: { id: "DEC1", expiresAt: Date.now() + 100_000 }, transferBlocked: "" },
    { id: "CA0", from: "+972505555555", to: "", kind: "unknown", name: "רון", reason: "", state: "message_taken", startedAt: Date.now() - 9e5, durationSec: 40, costUsd: 0.07, summary: "השאיר הודעה", decision: null, transferBlocked: "loop_forwarded_from_owner" },
  ],
  messages: [] as never[],
});
beforeEach(() => { vi.clearAllMocks(); api.getTelOverview.mockResolvedValue(base()); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const ready = async () => { render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) פעיל"); };

describe("telephony admin screen", () => {
  it("shows the pending caller and sends the owner's decision bound to that decision id", async () => {
    await ready();
    expect(screen.getByRole("region", { name: "שיחה ממתינה להחלטה" })).toHaveTextContent("סיבה: פגישה");
    fireEvent.click(screen.getByRole("button", { name: "העבר אליי" }));
    await waitFor(() => expect(api.telDecide).toHaveBeenCalledWith("CA1", "DEC1", "approve"));
  });
  it("decline and leave-a-message are separate explicit actions", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "דחה" })); await waitFor(() => expect(api.telDecide).toHaveBeenCalledWith("CA1", "DEC1", "decline"));
    fireEvent.click(screen.getByRole("button", { name: "שתשאיר הודעה" })); await waitFor(() => expect(api.telDecide).toHaveBeenCalledWith("CA1", "DEC1", "message"));
  });
  it("history shows state, duration, cost, summary and why a transfer was blocked", async () => {
    await ready();
    expect(screen.getByText(/הודעה נרשמה · 0:40 · \$0.07/)).toBeInTheDocument();
    expect(screen.getByText("השאיר הודעה")).toBeInTheDocument();
    expect(screen.getByText(/מניעת לולאה: השיחה הופנתה מהקו שלך/)).toBeInTheDocument();
  });
  it("on/off switch calls the server; a server refusal is shown in Hebrew", async () => {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "כבה" })); await waitFor(() => expect(api.telSetSwitch).toHaveBeenCalledWith(false));
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false });
    api.telSetSwitch.mockRejectedValueOnce(new ApiError("יש להגדיר את המספר שלך ואת המספר של מאיה לפני ההפעלה.", 409));
    cleanup(); render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    fireEvent.click(screen.getByRole("button", { name: "הפעל" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("יש להגדיר את המספר שלך ואת המספר של מאיה לפני ההפעלה."));
  });
  it("outbound dialing is two steps: request shows the exact number, confirm sends the approval id with that same number", async () => {
    api.telDialRequest.mockResolvedValue({ approval_id: "AP1", to: "+972506666666", name: "", purpose: "לקבוע תור", expires_in: 120 });
    await ready(); fireEvent.click(screen.getByRole("tab", { name: "חיוג" }));
    fireEvent.click(screen.getByRole("button", { name: "הקלד מספר ומטרה" }));
    fireEvent.change(screen.getByLabelText("שם היעד"), { target: { value: "מרפאת השיניים" } });
    fireEvent.change(screen.getByLabelText("מספר לחיוג"), { target: { value: "050-6666666" } });
    fireEvent.change(screen.getByLabelText("מטרת השיחה"), { target: { value: "לקבוע תור" } });
    fireEvent.click(screen.getByRole("button", { name: "המשך לאישור" }));
    const dialog = await screen.findByRole("alertdialog", { name: "אישור חיוג" });
    expect(dialog).toHaveTextContent("050-666-6666"); expect(dialog).toHaveTextContent("לקבוע תור");
    expect(api.telDialConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /אשר וחייג/ }));
    await waitFor(() => expect(api.telDialConfirm).toHaveBeenCalledWith("AP1", "+972506666666", "לקבוע תור"));
  });
  it("dialing is not offered when the service is off", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    fireEvent.click(screen.getByRole("tab", { name: "חיוג" }));
    expect(screen.getByText("החיוג זמין רק כשהשירות פעיל.")).toBeInTheDocument(); expect(screen.queryByLabelText("מספר לחיוג")).toBeNull();
  });
  it("contacts: add a blocked number and save the whole list", async () => {
    await ready(); fireEvent.click(screen.getByRole("tab", { name: "אנשי קשר" }));
    fireEvent.change(screen.getByLabelText("שם"), { target: { value: "ספאם" } });
    fireEvent.change(screen.getByLabelText("מספר"), { target: { value: "050-9999999" } });
    fireEvent.change(screen.getByLabelText("סוג"), { target: { value: "blocked" } });
    fireEvent.click(screen.getByRole("button", { name: /הוסף/ }));
    fireEvent.click(screen.getByRole("button", { name: "שמור אנשי קשר" }));
    await waitFor(() => expect(api.telSaveConfig).toHaveBeenCalledWith({ contacts: [{ number: "+972502222222", name: "אמא", kind: "vip" }, { number: "050-9999999", name: "ספאם", kind: "blocked" }] }));
  });
  it("delete-all needs a confirmation; cancelling sends nothing", async () => {
    await ready();
    const c = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: /מחק את כל ההיסטוריה/ })); expect(api.telDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /מחק את כל ההיסטוריה/ })); await waitFor(() => expect(api.telDelete).toHaveBeenCalledWith("all_history"));
    c.mockRestore();
  });
  it("transfer unavailable (serverTransfer=false): the approve button is disabled and labelled, nothing is sent", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), capabilities: { serverTransfer: false, outbound: true } });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) פעיל");
    expect(screen.queryByRole("button", { name: "העבר אליי" })).toBeNull();
    const b = screen.getByRole("button", { name: "העברה לא זמינה" }); expect(b).toBeDisabled();
    fireEvent.click(b); expect(api.telDecide).not.toHaveBeenCalled();
    expect(screen.getByText(/לא זמינה עד בדיקה אמיתית/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "שתשאיר הודעה" })); await waitFor(() => expect(api.telDecide).toHaveBeenCalledWith("CA1", "DEC1", "message"));
  });
  it("cannot be turned on without a provider and both numbers (installed state: provider sip, no numbers)", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false, provider: "sip", capabilities: { serverTransfer: false }, settings: { ownerNumber: "", mayaNumber: "", forwardingNumbers: [] }, calls: [] });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    const on = screen.getByRole("button", { name: "הפעל" }); expect(on).toBeDisabled();
    fireEvent.click(on); expect(api.telSetSwitch).not.toHaveBeenCalled();
    expect(screen.getByText(/חסר: מזהה סוכנת הטלפון, המספר של מאיה/)).toBeInTheDocument();
  });
  it("SIP (Telnyx -> ElevenLabs): can be turned on once the phone agent id and both numbers are set", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false, provider: "sip", capabilities: { serverTransfer: false }, settings: { ...base().settings, phoneAgentId: "agent_phone12345", messageNotify: "urgent" }, calls: [] });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    expect(screen.getByRole("button", { name: "הפעל" })).not.toBeDisabled();
    expect(screen.queryByText(/חסר:/)).not.toBeInTheDocument();
  });
  it("SIP without a personal number can be turned on (Maya answers only her own number)", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false, provider: "sip", capabilities: { serverTransfer: false }, settings: { ...base().settings, ownerNumber: "", phoneAgentId: "agent_phone12345", messageNotify: "urgent" }, calls: [] });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    expect(screen.getByRole("button", { name: "הפעל" })).not.toBeDisabled();
  });
  it("switching Maya's number is a settings change only: the new number is saved with the same agent id", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false, provider: "sip", capabilities: { serverTransfer: false }, settings: { ...base().settings, phoneAgentId: "agent_phone12345", messageNotify: "urgent" }, calls: [] });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    const settingsTab = screen.queryByRole("button", { name: "הגדרות" }) ?? screen.queryByRole("tab", { name: "הגדרות" }); if (settingsTab) fireEvent.click(settingsTab);
    fireEvent.change(await screen.findByLabelText(/המספר של מאיה/), { target: { value: "+972531234567" } });
    fireEvent.click(screen.getByRole("button", { name: "שמור הגדרות" }));
    await waitFor(() => expect(api.telSaveConfig).toHaveBeenCalled());
    const sent = JSON.stringify((api.telSaveConfig as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]);
    expect(sent).toContain("+972531234567"); expect(sent).toContain("agent_phone12345");
  });
  it("health card: lists faults and missing server pieces by name, never values; hidden when off and nothing to show", async () => {
    const health = { readiness: { toolToken: false, webhookSecret: true, mayaNumber: true, phoneAgentId: true }, lastOk: {}, issues: [{ kind: "message_lost", count: 2, last: Date.now() }], alertsToday: 1 };
    api.getTelOverview.mockResolvedValue({ ...base(), health });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) פעיל");
    expect(screen.getByText(/לא מוכן: טוקן כלים בשרת/)).toBeInTheDocument();
    expect(screen.getByText(/שיחה בלי הודעה · 2 פעמים/)).toBeInTheDocument();
    cleanup();
    api.getTelOverview.mockResolvedValue({ ...base(), enabled: false, health: { ...health, readiness: { toolToken: true, webhookSecret: true, mayaNumber: true, phoneAgentId: true }, issues: [] } });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) כבוי");
    expect(screen.queryByLabelText("תקינות")).not.toBeInTheDocument();
  });
  it("recovered messages are labelled; an incomplete one says it needs review", async () => {
    const msg = (id: string, complete: boolean) => ({ id, callId: "c", at: Date.now(), from: "+972504444444", name: "דני", callback: "+972504444444", subject: complete ? "רכב" : "", urgency: "normal", text: "t", read: false, source: "post_call" as const, complete });
    api.getTelOverview.mockResolvedValue({ ...base(), messages: [msg("m1", true), msg("m2", false)] as never[] });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) פעיל");
    const tab = screen.getAllByRole("tab").find((t) => /הודעות/.test(t.textContent || "")) ?? screen.getAllByRole("button").find((t) => /הודעות/.test(t.textContent || ""));
    fireEvent.click(tab!);
    expect(await screen.findByText("שוחזרה מסיכום השיחה")).toBeInTheDocument();
    expect(screen.getByText("לבדיקה: חסרים פרטים")).toBeInTheDocument();
  });
  it("approving never claims the call was transferred", async () => {
    await ready(); fireEvent.click(screen.getByRole("button", { name: "העבר אליי" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(String((toast.success as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0])).not.toMatch(/הועבר|תועבר/);
  });
  it("an expired decision disables the buttons", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), calls: [{ ...base().calls[0]!, decision: { id: "DEC1", expiresAt: Date.now() - 1 } }] });
    render(<TelephonyPage />); await screen.findByText("שירות הטלפון (SIP) פעיל");
    expect(screen.getByRole("button", { name: "העבר אליי" })).toBeDisabled();
    await act(async () => {});
  });
  it("unverified browser messages are shown apart from real messages, with accept (confirmed) and discard", async () => {
    const d = { ...base(), pendingMessages: [{ id: "P1", at: Date.now(), name: "משה", callback: "", subject: "לחזור אליי", urgency: "normal", text: "", state: "unverified", tries: 9, nextAt: 0, deleteAt: Date.now() + 9e8, lastResult: "not_found" }] };
    api.getTelOverview.mockResolvedValue(d); await ready(); fireEvent.click(screen.getByRole("tab", { name: /הודעות/ }));
    expect(await screen.findByText(/אינן הודעות מאושרות/)).toBeTruthy(); expect(screen.getByText("לא אומתה תוך 24 שעות")).toBeTruthy();
    const cf = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "מחק הודעה שלא אומתה" })); expect(api.telPendingAction).not.toHaveBeenCalledWith("P1", "discard");
    fireEvent.click(screen.getByRole("button", { name: "מחק הודעה שלא אומתה" })); await waitFor(() => expect(api.telPendingAction).toHaveBeenCalledWith("P1", "discard")); cf.mockRestore();
    vi.spyOn(window, "confirm").mockReturnValue(true); fireEvent.click(screen.getByRole("button", { name: "קבל כהודעה" })); await waitFor(() => expect(api.telPendingAction).toHaveBeenCalledWith("P1", "accept"));
  });
  it("every confirmed message has a trash button; it asks first, cancelling deletes nothing, confirming deletes exactly that message", async () => {
    api.getTelOverview.mockResolvedValue({ ...base(), messages: [
      { id: "M1", callId: "CA0", at: Date.now(), from: "+972505555555", name: "רון", callback: "+972505555555", subject: "פגישה", urgency: "normal", text: "", read: false },
      { id: "M2", callId: "", at: Date.now() - 1000, from: "", name: "דנה", callback: "", subject: "שאלה", urgency: "normal", text: "", read: true },
    ] });
    await ready(); fireEvent.click(screen.getByRole("tab", { name: /הודעות/ }));
    const btns = screen.getAllByRole("button", { name: "מחק הודעה" }); expect(btns).toHaveLength(2);
    const cf = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(btns[1]!); expect(api.telDelete).not.toHaveBeenCalled();
    fireEvent.click(btns[1]!); await waitFor(() => expect(api.telDelete).toHaveBeenCalledWith("message", "M2")); expect(api.telDelete).toHaveBeenCalledTimes(1); cf.mockRestore();
  });
});
