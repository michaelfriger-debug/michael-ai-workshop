import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, looksLikeCallRequest, type TelOutboundCall } from "@/lib/api";
import { mockTelOverview } from "@/mocks/telephony";

const api = vi.hoisted(() => ({
  getTelOverview: vi.fn(), telDialRequest: vi.fn(), telDialConfirm: vi.fn(), telDialParse: vi.fn(), getTelOutbound: vi.fn(),
  telSetOutSwitch: vi.fn(async () => ({ ok: true, enabled: true })), getTelHistory: vi.fn(), getTelHistoryItem: vi.fn(),
}));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api, isMockMode: () => false }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<typeof import("@tanstack/react-router")>()), Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { TelephonyPage } from "@/routes/telephony";
import { CallCard, localNumber } from "@/components/telephony/CallCard";
import { CallHistory } from "@/components/telephony/CallHistory";

const TO = "+972501112222", WHY = "לשאול אם הרכב מוכן";
const parsed = { status: "ok", to: TO, name: "מוסך אבי", known: true, purpose: WHY, later: false };
const stored = { approval_id: "AP1", to: TO, name: "מוסך אבי", purpose: WHY, expires_in: 120 };
const result = (x: Partial<TelOutboundCall> = {}): TelOutboundCall => ({ id: "conv_1", conversationId: "conv_1", to: TO, name: "מוסך אבי", purpose: WHY, startedAt: 1, durationSec: 30, costUsd: 0.05, active: false, outcome: "completed", outcomeText: "הסתיימה, התקבלה תשובה", summary: "מה נאמר: הרכב מוכן.", summaryReady: true, deleteAt: 0, ...x });
const calls = (...c: TelOutboundCall[]) => api.getTelOutbound.mockResolvedValue({ enabled: true, retentionDays: 30, calls: c });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const card = (text = "מאיה, תתקשרי למוסך ותשאלי אם הרכב מוכן") => { const f = { onClose: vi.fn(), onSendToHermes: vi.fn(), onNote: vi.fn(), onChanged: vi.fn() }; render(<CallCard text={text} {...f} />); return f; };
const toApproval = async () => { await screen.findByRole("button", { name: "המשך לאישור" }); click("המשך לאישור"); return screen.findByRole("alertdialog", { name: "אישור חיוג" }); };

beforeEach(() => {
  vi.clearAllMocks();
  api.telDialParse.mockResolvedValue(parsed); api.telDialRequest.mockResolvedValue(stored); api.telDialConfirm.mockResolvedValue({ ok: true, call_id: "conv_1" }); calls(result());
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("call card", () => {
  it("shows exactly what the server stored, dials only on the approve click, and then shows the result", async () => {
    const f = card();
    const dialog = await toApproval();
    expect(dialog).toHaveTextContent("מוסך אבי"); expect(dialog).toHaveTextContent("050-111-2222"); expect(dialog).toHaveTextContent(WHY);
    expect(api.telDialConfirm).not.toHaveBeenCalled();
    click("אשר וחייג"); click(/אשר וחייג|מחייגת/); // a double click
    await waitFor(() => expect(screen.getByRole("region", { name: "מצב השיחה" })).toHaveTextContent("הסתיימה, התקבלה תשובה"));
    expect(api.telDialConfirm).toHaveBeenCalledOnce(); expect(api.telDialConfirm).toHaveBeenCalledWith("AP1", TO, WHY);
    expect(screen.getByText("מה נאמר: הרכב מוכן.")).toBeInTheDocument();
    expect(f.onNote.mock.calls.map((c) => c[0]).join(" ")).not.toContain("הרכב"); // the content is not kept in the chat
    expect(f.onNote).toHaveBeenCalledTimes(2);
  });
  it("asks about unknown words, sends exactly these words only after the owner approved them, and forgets them when the purpose changes", async () => {
    const no = () => new ApiError("יש במטרה מילים שהמערכת לא מכירה.", 422, "purpose_unclear", { words: ["קומפרסור", "בוכנה"] });
    api.telDialRequest.mockRejectedValueOnce(no()).mockRejectedValueOnce(no());
    card(); await screen.findByRole("button", { name: "המשך לאישור" }); click("המשך לאישור");
    expect(await screen.findByRole("group", { name: "מילים לבדיקה" })).toHaveTextContent("קומפרסור, בוכנה");
    fireEvent.change(screen.getByLabelText("מטרת השיחה"), { target: { value: "לשאול על הקומפרסור" } });
    expect(screen.queryByRole("group", { name: "מילים לבדיקה" })).toBeNull();
    click("המשך לאישור"); await screen.findByRole("group", { name: "מילים לבדיקה" });
    expect(api.telDialRequest.mock.calls.map((c) => c[3])).toEqual([[], []]);
    click("המילים בסדר, המשך"); await screen.findByRole("alertdialog", { name: "אישור חיוג" });
    expect(api.telDialRequest).toHaveBeenLastCalledWith("050-111-2222", "לשאול על הקומפרסור", "מוסך אבי", ["קומפרסור", "בוכנה"]);
    expect(api.telDialConfirm).not.toHaveBeenCalled();
  });
  it("shows the kind of a sensitive purpose, and offers no way around it", async () => {
    api.telDialRequest.mockRejectedValue(new ApiError("המטרה כוללת מידע רגיש", 422, "purpose_sensitive", { category: "מידע רפואי" }));
    card(); await screen.findByRole("button", { name: "המשך לאישור" }); click("המשך לאישור");
    expect(await screen.findByRole("alert")).toHaveTextContent("מידע רגיש (מידע רפואי)");
    expect(screen.queryByRole("button", { name: /בסדר/ })).toBeNull();
  });
  it("needs a name before anything is sent", async () => {
    api.telDialParse.mockResolvedValue({ ...parsed, name: "" }); card(); await screen.findByRole("button", { name: "המשך לאישור" }); click("המשך לאישור");
    expect(screen.getByRole("alert")).toHaveTextContent("כתוב את שם האדם"); expect(api.telDialRequest).not.toHaveBeenCalled();
  });
  it("an internal error while dialing is not shown as \"no call went out\"", async () => {
    api.telDialConfirm.mockRejectedValue(new ApiError("שגיאה", 502, "tel_failed")); card(); await toApproval(); click("אשר וחייג");
    expect(await screen.findByText("מצב השיחה לא ידוע")).toBeInTheDocument(); expect(screen.queryByRole("button", { name: "חזור לפרטים" })).toBeNull();
  });
  it("a refusal before dialing says that no call went out", async () => {
    api.telDialConfirm.mockRejectedValue(new ApiError("הסוכנת היוצאת עדיין לא בגרסה", 409, "agent_not_two_stage")); card(); await toApproval(); click("אשר וחייג");
    expect(await screen.findByText("השיחה לא יצאה")).toBeInTheDocument(); expect(screen.getByRole("alert")).toHaveTextContent("הסוכנת היוצאת");
  });
  it("the approval text comes from the server, not from the form", async () => {
    api.telDialRequest.mockResolvedValue({ ...stored, purpose: "מה שנשמר בשרת" });
    card(); expect(await toApproval()).toHaveTextContent("מה שנשמר בשרת");
    click("אשר וחייג"); await waitFor(() => expect(api.telDialConfirm).toHaveBeenCalledWith("AP1", TO, "מה שנשמר בשרת"));
  });
  it("ambiguous contacts are listed and never chosen for the owner", async () => {
    api.telDialParse.mockResolvedValue({ status: "ambiguous", name: "דני", purpose: "למסור שלום", later: false, options: [{ to: "+972503334444", name: "דני כהן" }, { to: "+972505556666", name: "דני לוי" }] });
    card("תתקשרי לדני ותגידי שלום"); await screen.findByRole("group", { name: "בחר למי להתקשר" });
    expect(screen.getByLabelText("מספר לחיוג")).toHaveValue(""); click("המשך לאישור"); expect(screen.getByRole("alert")).toHaveTextContent("חסר מספר"); expect(api.telDialRequest).not.toHaveBeenCalled();
    click(/דני לוי/); click("המשך לאישור"); await waitFor(() => expect(api.telDialRequest).toHaveBeenCalledWith("050-555-6666", "למסור שלום", "דני לוי", []));
  });
  it("missing purpose, unknown contact and a later time: an editable form with an explanation, no approval request", async () => {
    api.telDialParse.mockResolvedValue({ status: "none", name: "רופא", purpose: "", later: true });
    card("מחר תתקשרי לרופא"); await screen.findByText(/לא נמצא איש קשר/); expect(screen.getByText(/אי אפשר לתזמן/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("מספר לחיוג"), { target: { value: "0501112222" } }); click("המשך לאישור");
    expect(screen.getByRole("alert")).toHaveTextContent("כתוב מה לשאול"); expect(api.telDialRequest).not.toHaveBeenCalled();
  });
  it("a message that is not a call request, or a server without the feature, goes to Hermes", async () => {
    api.telDialParse.mockResolvedValue({ status: "unrecognized" }); let f = card("מי התקשר היום"); await waitFor(() => expect(f.onSendToHermes).toHaveBeenCalledOnce()); cleanup();
    api.telDialParse.mockRejectedValue(new ApiError("x", 404)); f = card(); await waitFor(() => expect(f.onSendToHermes).toHaveBeenCalledOnce()); expect(api.telDialRequest).not.toHaveBeenCalled();
  });
  it("the approval disappears after 2 minutes and nothing is dialed", async () => {
    api.telDialRequest.mockResolvedValue({ ...stored, expires_in: 1 }); card(); await toApproval();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("האישור פג"), { timeout: 3000 }); expect(screen.queryByRole("button", { name: "אשר וחייג" })).toBeNull(); expect(api.telDialConfirm).not.toHaveBeenCalled();
  });
  it("a known refusal can be corrected; an unclear result offers no new attempt", async () => {
    api.telDialConfirm.mockRejectedValueOnce(new ApiError("הגעת למגבלת החיוגים היומית.", 429, "dial_limit")); card(); await toApproval(); click("אשר וחייג");
    await screen.findByText("השיחה לא יצאה"); expect(screen.getByRole("alert")).toHaveTextContent("מגבלת החיוגים"); expect(screen.getByRole("button", { name: "חזור לפרטים" })).toBeInTheDocument(); cleanup();
    for (const e of [new ApiError("x", 502, "provider_unknown"), new ApiError("x", 502, ""), new ApiError("x")]) {
      api.telDialConfirm.mockRejectedValueOnce(e); card(); await toApproval(); click("אשר וחייג"); await screen.findByText("מצב השיחה לא ידוע"); expect(screen.queryByRole("button", { name: "חזור לפרטים" })).toBeNull(); cleanup();
    }
  });
  it("closing the card during the call does not dial again and does not break", async () => {
    calls(result({ active: true, outcome: "", outcomeText: "מחייגת או בשיחה", summary: "", summaryReady: false })); const f = card(); await toApproval(); click("אשר וחייג"); await screen.findByRole("region", { name: "מצב השיחה" }); click("סגור"); expect(f.onClose).toHaveBeenCalled(); await act(async () => { cleanup(); }); expect(api.telDialConfirm).toHaveBeenCalledOnce();
  });
  it("numbers are shown the local way", () => { expect(localNumber("+972501234567")).toBe("050-123-4567"); expect(localNumber("+97231234567")).toBe("03-123-4567"); });
});

describe("which chat messages are checked", () => {
  it("only wording of a call request", () => {
    for (const t of ["מאיה, תתקשרי למוסך", "תתקשר לדני", "אני רוצה שתתקשרי לאבא", "תרימי טלפון למוסך", "תגיד למאיה שתחייג לדני"]) expect(looksLikeCallRequest(t), t).toBe(true);
    for (const t of ["אל תתקשרי למוסך", "מה שלומך", "סכם את השיחה", "תזכיר לי להתקשר לדני", "ההתקשרות עם הספק", "x".repeat(600)]) expect(looksLikeCallRequest(t), t).toBe(false);
  });
});

const ov = (enabled: boolean) => ({ ...structuredClone(mockTelOverview), enabled: true, capabilities: { outbound: false }, outbound: { enabled, configured: true, monthSpentUsd: 0.5, monthlyBudgetUsd: 10 } });
const openDial = async (enabled = true) => { api.getTelOverview.mockResolvedValue(ov(enabled)); render(<TelephonyPage />); fireEvent.click(await screen.findByRole("tab", { name: "חיוג" })); };
describe("dial tab", () => {
  it("a command opens the same card", async () => {
    await openDial(); fireEvent.change(screen.getByLabelText("פקודת חיוג"), { target: { value: "תתקשרי למוסך ותשאלי אם הרכב מוכן" } }); click(/המשך/);
    expect(await toApproval()).toHaveTextContent(WHY); expect(screen.queryByRole("button", { name: /Hermes/ })).toBeNull(); expect(api.telDialConfirm).not.toHaveBeenCalled();
  });
  it("outbound switch off: dialing controls are hidden and the switch can turn it on", async () => {
    await openDial(false); expect(screen.getByText("החיוג היוצא כבוי. הפעל אותו כדי לבקש חיוג.")).toBeInTheDocument(); expect(screen.queryByLabelText("פקודת חיוג")).toBeNull();
    click("הפעל חיוג יוצא"); await waitFor(() => expect(api.telSetOutSwitch).toHaveBeenCalledWith(true));
  });
});

describe("outbound calls in the history", () => {
  it("lists target, result and purpose, and shows the summary even when the provider has no conversation", async () => {
    const row = (id: string, call: TelOutboundCall | null) => ({ id, agent: "outbound", source: "phone", startedAt: 1, durationSec: 0, status: "done", result: "", title: "שיחה ישנה", userMessages: 0, language: "", costUsd: 0, hasMessage: false, call });
    api.getTelHistory.mockImplementation(async (agent: string) => ({ agent, rows: agent === "outbound" ? [row("conv_1", result()), row("conv_2", result({ id: "conv_2", outcome: "no_answer", outcomeText: "אין מענה", summary: "לא התקיימה שיחה, ולכן אין תשובה." })), row("conv_9", null)] : [], nextCursor: "", hasMore: false }));
    api.getTelHistoryItem.mockRejectedValue(new ApiError("השיחה לא נמצאה.", 404));
    render(<CallHistory enabled deleteEnabled={false} />); click("יוצאות");
    await screen.findByText("מוסך אבי: אין מענה"); expect(screen.getByText("מוסך אבי: הסתיימה, התקבלה תשובה")).toBeInTheDocument(); expect(screen.getByText("שיחה ישנה")).toBeInTheDocument();
    click(/אין מענה/); expect(await screen.findByText("לא התקיימה שיחה, ולכן אין תשובה.")).toBeInTheDocument(); expect(api.getTelHistoryItem).toHaveBeenCalledWith("conv_2", "outbound");
  });
});

describe("every refusal of the outbound server has its own Hebrew text", () => {
  const CODES = ["name_required", "name_sensitive", "purpose_sensitive", "purpose_free_message", "purpose_unclear", "provider_not_supported", "purpose_channel_not_configured", "agent_not_two_stage", "purpose_in_request", "unexpected_address", "tel_failed", "no_approval", "purpose", "purpose_mismatch", "number", "number_not_israeli", "outbound_disabled", "outbound_not_configured", "duration_unverified", "provider", "provider_unknown", "recent_dial", "used", "expired", "busy", "budget", "dial_limit", "number_mismatch"];
  it.each(CODES)("%s", async (code) => {
    const real = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: code, words: ["א"] }), { status: 422 })));
    const e = await real.telDialRequest("1", "2", "3").catch((x: unknown) => x) as ApiError; vi.unstubAllGlobals();
    expect(e.apiCode).toBe(code); expect(e.body?.["words"]).toEqual(["א"]); expect(e.message).not.toMatch(/^הבקשה נכשלה|[a-z_]{4,}/);
  });
});
