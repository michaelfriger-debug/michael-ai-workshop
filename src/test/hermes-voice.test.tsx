import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ startVoiceSession: vi.fn(), endVoiceSession: vi.fn(async () => {}) }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api }));
const sdk = vi.hoisted(() => ({ cbs: {} as Record<string, (...a: never[]) => void>, endSession: vi.fn(async () => {}), setMicMuted: vi.fn(), startSession: vi.fn() }));
vi.mock("@elevenlabs/client", () => ({ Conversation: { startSession: sdk.startSession } }));
import { ApiError } from "@/lib/api";
import { useHermesVoice } from "@/hooks/use-hermes-voice";

const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const stopTrack = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  api.startVoiceSession.mockResolvedValue({ signedUrl: "wss://x/y", maxSeconds: 5, remainingToday: 4 });
  sdk.startSession.mockImplementation(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; return { endSession: sdk.endSession, setMicMuted: sdk.setMicMuted }; });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) } });
});
afterEach(() => { vi.useRealTimers(); });

describe("useHermesVoice", () => {
  it("connects with the signed URL only, then ends and releases the server slot", async () => {
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(sdk.startSession).toHaveBeenCalledTimes(1);
    expect(Object.keys(sdk.startSession.mock.calls[0]![0]).filter((k) => /key|agent/i.test(k))).toEqual([]);
    expect(sdk.startSession.mock.calls[0]![0].signedUrl).toBe("wss://x/y");
    expect(stopTrack).toHaveBeenCalled(); // the permission probe stream is closed
    expect(result.current.status).toBe("connected");
    await act(async () => { await result.current.end(); });
    expect(result.current.status).toBe("idle"); expect(sdk.endSession).toHaveBeenCalledTimes(1); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.end(); });
    expect(api.endVoiceSession).toHaveBeenCalledTimes(1); // idempotent
  });
  it("mic denied: no server session is requested and nothing is released", async () => {
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("denied"));
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(api.startVoiceSession).not.toHaveBeenCalled(); expect(api.endVoiceSession).not.toHaveBeenCalled();
    expect(result.current.status).toBe("error"); expect(result.current.error).toContain("מיקרופון");
  });
  it("server refusal (busy): shows the message and does NOT free the other session", async () => {
    api.startVoiceSession.mockRejectedValueOnce(new ApiError("שיחה כבר פעילה. סיים אותה ונסה שוב.", 409));
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.status).toBe("error"); expect(result.current.error).toContain("כבר פעילה");
    expect(api.endVoiceSession).not.toHaveBeenCalled(); expect(sdk.startSession).not.toHaveBeenCalled();
  });
  it("SDK failure after a granted session releases the slot", async () => {
    sdk.startSession.mockRejectedValueOnce(new Error("ws"));
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.status).toBe("error"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("ends by itself at maxSeconds and counts time", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(3000); }); expect(result.current.seconds).toBe(3);
    await act(async () => { vi.advanceTimersByTime(2500); }); await flush();
    expect(result.current.status).toBe("idle"); expect(sdk.endSession).toHaveBeenCalled(); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("mic mode, mute and disconnect from the agent side", async () => {
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    act(() => { (sdk.cbs['onModeChange'] as (p: { mode: string }) => void)({ mode: "speaking" }); }); expect(result.current.mode).toBe("speaking");
    act(() => { result.current.toggleMute(); }); expect(sdk.setMicMuted).toHaveBeenCalledWith(true); expect(result.current.muted).toBe(true);
    await act(async () => { (sdk.cbs['onDisconnect'] as () => void)(); }); await flush();
    expect(result.current.status).toBe("idle"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("unmount during a call ends it", async () => {
    const { result, unmount } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    unmount(); await flush();
    expect(sdk.endSession).toHaveBeenCalled(); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
});
