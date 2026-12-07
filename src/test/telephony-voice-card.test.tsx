import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Browser voice call on the telephony page: independent of the SIP service (works while SIP is OFF), never calls a
// telephony write API, shows connection type, limits and errors.
const api = vi.hoisted(() => ({
  getTelOverview: vi.fn(), telSetSwitch: vi.fn(), telDecide: vi.fn(), telSaveConfig: vi.fn(), telDialRequest: vi.fn(), telDialConfirm: vi.fn(), telDelete: vi.fn(),
  startVoiceSession: vi.fn(), endVoiceSession: vi.fn(async () => {}), pingVoiceSession: vi.fn(async () => true), extendVoiceSession: vi.fn(),
}));
const sdk = vi.hoisted(() => ({ startSession: vi.fn() }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api, isMockMode: () => false }));
vi.mock("@elevenlabs/client", () => ({ Conversation: { startSession: sdk.startSession } }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { TelephonyPage } from "@/routes/telephony";
import { ApiError, VOICE_OFF_MESSAGE } from "@/lib/api";

const sipOff = () => ({
  enabled: false, provider: "sip", capabilities: { serverTransfer: false, outbound: false },
  limits: { maxConcurrent: 1, callsPerDay: 20, maxCallSec: 300, monthlyBudgetUsd: 20, dialsPerDay: 5, retentionDays: 30 },
  usage: { day: "", month: "", callsToday: 0, dialsToday: 0, costMonthUsd: 0 },
  settings: { ownerNumber: "", mayaNumber: "", forwardingNumbers: [] as string[] }, contacts: [], calls: [], messages: [], dials: [],
  readiness: { toolToken: true, webhookSecret: false, mayaNumber: false, phoneAgentId: false },
});
Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) }, configurable: true });
Object.defineProperty(navigator, "permissions", { value: { query: vi.fn(async () => ({ state: "granted" })) }, configurable: true });

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("browser voice card on the telephony page", () => {
  it("is shown while SIP is off, and the SIP switch stays untouched", async () => {
    api.getTelOverview.mockResolvedValue(sipOff());
    render(<TelephonyPage />);
    expect(await screen.findByRole("region", { name: "שיחת דפדפן עם מאיה" })).toBeTruthy();
    await screen.findByText("שירות הטלפון (SIP) כבוי");
    expect(screen.getByText(/נפרד משירות הטלפון \(SIP\)/)).toBeTruthy();
    expect(api.telSetSwitch).not.toHaveBeenCalled();
  });

  it("starts a WebRTC voice session (not SIP) and shows connection type, interrupt hint and remaining sessions", async () => {
    api.getTelOverview.mockResolvedValue(sipOff());
    api.startVoiceSession.mockResolvedValue({ conversationToken: "tok", signedUrl: "wss://x/y", maxSeconds: 180, remainingToday: 7, warnAfterSeconds: 1500, canExtend: false });
    sdk.startSession.mockImplementation(async (o: { onConnect: () => void }) => { o.onConnect(); return { endSession: vi.fn(async () => {}), setMicMuted: vi.fn() }; });
    render(<TelephonyPage />);
    fireEvent.click(await screen.findByRole("button", { name: /דבר עם מאיה/ }));
    await screen.findByText(/חיבור WebRTC: ביטול הד פעיל/);
    expect(sdk.startSession).toHaveBeenCalledTimes(1);
    expect(sdk.startSession.mock.calls[0]![0].connectionType).toBe("webrtc");
    expect(screen.getByText(/אפשר לקטוע את מאיה בכל רגע/)).toBeTruthy();
    expect(screen.getByText("שיחות שנותרו היום: 7")).toBeTruthy();
    for (const f of [api.telSetSwitch, api.telDecide, api.telSaveConfig, api.telDialRequest, api.telDialConfirm, api.telDelete]) expect(f).not.toHaveBeenCalled();
  });

  it("falls back to WebSocket and says so (headphones recommended)", async () => {
    api.getTelOverview.mockResolvedValue(sipOff());
    api.startVoiceSession.mockResolvedValue({ conversationToken: "tok", signedUrl: "wss://x/y", maxSeconds: 180, remainingToday: 3 });
    sdk.startSession.mockImplementationOnce(async () => { throw new Error("rtc"); })
      .mockImplementationOnce(async (o: { onConnect: () => void }) => { o.onConnect(); return { endSession: vi.fn(async () => {}), setMicMuted: vi.fn() }; });
    render(<TelephonyPage />);
    fireEvent.click(await screen.findByRole("button", { name: /דבר עם מאיה/ }));
    await screen.findByText(/חיבור גיבוי \(WebSocket\)/);
  });

  it("voice switched off on the server: clear message, no retry button, telephony page keeps working", async () => {
    api.getTelOverview.mockResolvedValue(sipOff());
    api.startVoiceSession.mockRejectedValue(new ApiError(VOICE_OFF_MESSAGE, 503));
    render(<TelephonyPage />);
    fireEvent.click(await screen.findByRole("button", { name: /דבר עם מאיה/ }));
    await waitFor(() => expect(api.startVoiceSession).toHaveBeenCalled());
    expect(sdk.startSession).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("button", { name: /התחל שיחה|נסה שוב/ })).toBeNull());
    expect(screen.getByText("שירות הטלפון (SIP) כבוי")).toBeTruthy();
  });
});
