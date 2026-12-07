import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  telVoiceDiagList: vi.fn(), telVoiceDiagClear: vi.fn(async () => ({ ok: true })), telVoiceDiagSwitch: vi.fn(async (on: boolean) => ({ ok: true, enabled: on })),
  startVoiceSession: vi.fn(), endVoiceSession: vi.fn(async () => {}), pingVoiceSession: vi.fn(async () => true as boolean | null), extendVoiceSession: vi.fn(async () => 3600),
}));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api }));
const sdk = vi.hoisted(() => ({ cbs: {} as Record<string, (...a: never[]) => void>, startSession: vi.fn(), endSession: vi.fn(async () => {}) }));
vi.mock("@elevenlabs/client", () => ({ Conversation: { startSession: sdk.startSession } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { VoiceDiagLogs } from "@/components/telephony/VoiceDiagLogs";
import { useHermesVoice } from "@/hooks/use-hermes-voice";

const list = (over = {}) => ({ enabled: true, retentionDays: 3, maxSessions: 30, sessions: [{ at: 1, callId: "conv_demo0000000000000001", transport: "webrtc", verdict: "browser_playback", audio: "silent", mic: "heard", chunkMetric: "counted", outputs: 1, visible: true, env: "android-chrome", seconds: 41, events: [{ t: 0, ev: "start" }] }], ...over });

describe("admin view of voice diagnostics", () => {
  beforeEach(() => { vi.clearAllMocks(); api.telVoiceDiagList.mockResolvedValue(list()); });
  it("OFF: only the switch is offered, nothing is loaded", async () => {
    render(<VoiceDiagLogs enabled={false} onChanged={() => {}} />);
    expect(screen.getByRole("button", { name: "הפעל אבחון" })).toBeInTheDocument(); expect(api.telVoiceDiagList).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "הפעל אבחון" }));
    await waitFor(() => expect(api.telVoiceDiagSwitch).toHaveBeenCalledWith(true));
  });
  it("ON: shows the verdict in words, the conversation id for ElevenLabs, device class and events", async () => {
    render(<VoiceDiagLogs enabled onChanged={() => {}} />);
    expect(await screen.findByText(/חשד לתקלת השמעה בדפדפן/)).toBeInTheDocument();
    expect(screen.getByText("conv_demo0000000000000001")).toBeInTheDocument(); expect(screen.getByText(/Chrome באנדרואיד/)).toBeInTheDocument();
  });
  it("switching OFF asks first (it wipes the stored reports); cancelling changes nothing", async () => {
    vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    render(<VoiceDiagLogs enabled onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "כבה אבחון" }));
    expect(api.telVoiceDiagSwitch).not.toHaveBeenCalled();
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "כבה אבחון" }));
    await waitFor(() => expect(api.telVoiceDiagSwitch).toHaveBeenCalledWith(false));
  });
  it("clear asks first and then deletes", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<VoiceDiagLogs enabled onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /מחק דוחות/ }));
    await waitFor(() => expect(api.telVoiceDiagClear).toHaveBeenCalledTimes(1));
  });
});

const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
describe("the report is built once, safely, when the call ends", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.pingVoiceSession.mockResolvedValue(true);
    api.startVoiceSession.mockResolvedValue({ conversationToken: "SECRET-TOKEN", signedUrl: "wss://secret/url", maxSeconds: 600, remainingToday: 3 });
    sdk.startSession.mockImplementation(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; return { endSession: sdk.endSession, setMicMuted: vi.fn(), getOutputVolume: () => 0, getInputVolume: () => 0, getId: () => "conv_6601m991kb78f67a7tthf9xe2x70" }; });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })), enumerateDevices: vi.fn(async () => [{ kind: "audiooutput" }]) } });
  });
  it("carries the conversation id, counts packets without keeping them, no secrets or text", async () => {
    const onReport = vi.fn();
    const { result } = renderHook(() => useHermesVoice({ onReport }));
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.diag.callId).toBe("conv_6601m991kb78f67a7tthf9xe2x70");
    act(() => { (sdk.cbs["onAudio"] as (a: string) => void)("AAAA"); (sdk.cbs["onAudio"] as (a: string) => void)("BBBB"); });
    act(() => { (sdk.cbs["onMessage"] as (m: { role: string; message: string }) => void)({ role: "user", message: "private words" }); });
    await act(async () => { await result.current.end(); });
    expect(onReport).toHaveBeenCalledTimes(1);
    const r = onReport.mock.calls[0]![0];
    expect(r.callId).toBe("conv_6601m991kb78f67a7tthf9xe2x70"); expect(r.transport).toBe("webrtc"); expect(r.events.map((e: { ev: string }) => e.ev)).toEqual(expect.arrayContaining(["start", "connected", "conversation", "msg_user", "end"]));
    expect(JSON.stringify(r)).not.toMatch(/SECRET|wss|private|AAAA|BBBB|Mozilla/);
  });
  it("a failing report handler never breaks ending the call", async () => {
    const { result } = renderHook(() => useHermesVoice({ onReport: () => { throw new Error("x"); } }));
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { await result.current.end(); }); expect(result.current.status).toBe("idle"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
});
