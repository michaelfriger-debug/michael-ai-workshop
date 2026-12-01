import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ startVoiceSession: vi.fn(), endVoiceSession: vi.fn(async () => {}), pingVoiceSession: vi.fn(async () => true as boolean | null), extendVoiceSession: vi.fn(async () => 3600) }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api }));
const sdk = vi.hoisted(() => ({ cbs: {} as Record<string, (...a: never[]) => void>, endSession: vi.fn(async () => {}), setMicMuted: vi.fn(), startSession: vi.fn() }));
vi.mock("@elevenlabs/client", () => ({ Conversation: { startSession: sdk.startSession } }));
import { ApiError } from "@/lib/api";
import { useHermesVoice } from "@/hooks/use-hermes-voice";

const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const stopTrack = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  api.pingVoiceSession.mockResolvedValue(true);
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
  it("heartbeat: pings every 15 s while connected; no ping after the call ends", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue({ signedUrl: "wss://x/y", maxSeconds: 600, remainingToday: 4 });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(30_000); }); await flush();
    expect(api.pingVoiceSession).toHaveBeenCalledTimes(2);
    await act(async () => { await result.current.end(); });
    await act(async () => { vi.advanceTimersByTime(60_000); }); await flush();
    expect(api.pingVoiceSession).toHaveBeenCalledTimes(2);
  });
  it("the server says the session is over (active:false): hang up and release", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue({ signedUrl: "wss://x/y", maxSeconds: 600, remainingToday: 4 }); api.pingVoiceSession.mockResolvedValue(false);
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(15_000); }); await flush();
    expect(result.current.status).toBe("idle"); expect(sdk.endSession).toHaveBeenCalled(); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("internet lost: pings fail for 45 s, then the call ends here too; a single missed ping does not end it", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue({ signedUrl: "wss://x/y", maxSeconds: 600, remainingToday: 4 }); api.pingVoiceSession.mockResolvedValue(null);
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(30_000); }); await flush();
    expect(result.current.status).toBe("connected");
    await act(async () => { vi.advanceTimersByTime(15_000); }); await flush();
    expect(result.current.status).toBe("error"); expect(result.current.error).toContain("אינטרנט"); expect(sdk.endSession).toHaveBeenCalled();
  });
  const LONG = { signedUrl: "wss://x/y", maxSeconds: 1800, remainingToday: 4, warnAfterSeconds: 1500, canExtend: true };
  it("long call: no warning before 25 min, a warning after 25 min; the call is NOT extended by itself", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue(LONG);
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(1499_000); }); expect(result.current.warn).toBe(false);
    await act(async () => { vi.advanceTimersByTime(2_000); }); expect(result.current.warn).toBe(true);
    expect(result.current.maxSeconds).toBe(1800); expect(api.extendVoiceSession).not.toHaveBeenCalled();
  });
  it("explicit extend moves the deadline to 60 min; the call does not end at 30 min; extend only once", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue(LONG);
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(1600_000); });
    await act(async () => { await result.current.extend(); });
    expect(api.extendVoiceSession).toHaveBeenCalledTimes(1); expect(result.current.maxSeconds).toBe(3600); expect(result.current.canExtend).toBe(false);
    await act(async () => { await result.current.extend(); }); expect(api.extendVoiceSession).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(300_000); }); expect(result.current.status).toBe("connected");
  });
  it("a refused extension shows the server's Hebrew reason and the call continues to its original end", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue(LONG); api.extendVoiceSession.mockRejectedValueOnce(new ApiError("אין מספיק דקות במכסה להארכה.", 409));
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { await result.current.extend(); });
    expect(result.current.error).toContain("אין מספיק"); expect(result.current.maxSeconds).toBe(1800); expect(result.current.status).toBe("connected");
    await act(async () => { vi.advanceTimersByTime(1801_000); }); await flush(); expect(result.current.status).toBe("idle");
  });
  it("no extend when the server did not offer it (trial call)", async () => {
    api.startVoiceSession.mockResolvedValue({ ...LONG, maxSeconds: 180, canExtend: false });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { await result.current.extend(); }); expect(api.extendVoiceSession).not.toHaveBeenCalled();
  });
  it("service switched off (503): flagged as off, not a generic error; other failures are not flagged", async () => {
    api.startVoiceSession.mockRejectedValueOnce(new ApiError("השירות הקולי עדיין לא הופעל.", 503));
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.off).toBe(true); expect(sdk.startSession).not.toHaveBeenCalled(); expect(api.endVoiceSession).not.toHaveBeenCalled();
    api.startVoiceSession.mockRejectedValueOnce(new ApiError("השיחה הקולית לא מורשית בשרת.", 503));
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.off).toBe(false); expect(result.current.status).toBe("error");
  });
});
