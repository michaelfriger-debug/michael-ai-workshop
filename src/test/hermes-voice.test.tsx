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
  const RTC = { signedUrl: "wss://x/y", conversationToken: "tok_1", maxSeconds: 180, remainingToday: 4, warnAfterSeconds: 1500, canExtend: false };
  const gum = () => (navigator.mediaDevices.getUserMedia as unknown as ReturnType<typeof vi.fn>);
  const perm = (state: string | null) => Object.defineProperty(navigator, "permissions", { configurable: true, value: state === null ? undefined : { query: vi.fn(async () => ({ state })) } });
  afterEach(() => perm(null));
  it("WebRTC first: token + connectionType webrtc, no signed URL and no key sent to the SDK", async () => {
    api.startVoiceSession.mockResolvedValue(RTC);
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(sdk.startSession).toHaveBeenCalledTimes(1);
    const o = sdk.startSession.mock.calls[0]![0] as Record<string, unknown>;
    expect(o["conversationToken"]).toBe("tok_1"); expect(o["connectionType"]).toBe("webrtc"); expect(o["signedUrl"]).toBeUndefined();
    expect(result.current.transport).toBe("webrtc"); expect(result.current.status).toBe("connected");
  });
  it("WebRTC fails to connect -> WebSocket fallback inside the SAME server session (no second session, slot not released)", async () => {
    api.startVoiceSession.mockResolvedValue(RTC);
    sdk.startSession.mockImplementationOnce(async () => { throw new Error("ice failed"); });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(sdk.startSession).toHaveBeenCalledTimes(2);
    const o = sdk.startSession.mock.calls[1]![0] as Record<string, unknown>;
    expect(o["signedUrl"]).toBe("wss://x/y"); expect(o["connectionType"]).toBe("websocket");
    expect(api.startVoiceSession).toHaveBeenCalledTimes(1); expect(api.endVoiceSession).not.toHaveBeenCalled();
    expect(result.current.transport).toBe("websocket"); expect(result.current.status).toBe("connected");
  });
  it("both transports fail -> error and the server slot is released once", async () => {
    api.startVoiceSession.mockResolvedValue(RTC);
    sdk.startSession.mockImplementation(async () => { throw new Error("down"); });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.status).toBe("error"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1); expect(result.current.transport).toBeNull();
  });
  it("token only (no signed URL): WebRTC failure is an error, no websocket attempt", async () => {
    api.startVoiceSession.mockResolvedValue({ ...RTC, signedUrl: undefined });
    sdk.startSession.mockImplementationOnce(async () => { throw new Error("ice failed"); });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(sdk.startSession).toHaveBeenCalledTimes(1); expect(result.current.status).toBe("error"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("a failed WebRTC attempt firing onError/onDisconnect does not end the call before the fallback", async () => {
    api.startVoiceSession.mockResolvedValue(RTC);
    sdk.startSession.mockImplementationOnce(async (o: Record<string, (...a: never[]) => void>) => { (o["onError"] as () => void)(); (o["onDisconnect"] as () => void)(); throw new Error("ice failed"); });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.status).toBe("connected"); expect(result.current.transport).toBe("websocket"); expect(api.endVoiceSession).not.toHaveBeenCalled();
  });
  it("microphone is really opened (probe) even when permission is already granted or unknown; refused without opening when 'denied'", async () => {
    perm("granted"); api.startVoiceSession.mockResolvedValue(RTC);
    let h = renderHook(() => useHermesVoice()); await act(async () => { void h.result.current.start(); }); await flush();
    expect(gum()).toHaveBeenCalledTimes(1); h.unmount(); await flush();
    vi.clearAllMocks(); api.startVoiceSession.mockResolvedValue(RTC);
    perm("prompt"); h = renderHook(() => useHermesVoice()); await act(async () => { void h.result.current.start(); }); await flush();
    expect(gum()).toHaveBeenCalledTimes(1); h.unmount(); await flush();
    vi.clearAllMocks(); api.startVoiceSession.mockResolvedValue(RTC); perm("denied");
    h = renderHook(() => useHermesVoice()); await act(async () => { void h.result.current.start(); }); await flush();
    expect(gum()).not.toHaveBeenCalled(); expect(api.startVoiceSession).not.toHaveBeenCalled(); expect(h.result.current.error).toContain("הרשאת מיקרופון");
  });
  it("WebRTC call: remote disconnect, network error and closing the window all end the call and release the slot", async () => {
    for (const how of ["disconnect", "error", "pagehide"] as const) {
      vi.clearAllMocks(); api.startVoiceSession.mockResolvedValue(RTC); api.pingVoiceSession.mockResolvedValue(true);
      sdk.startSession.mockImplementation(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; return { endSession: sdk.endSession, setMicMuted: sdk.setMicMuted }; });
      const h = renderHook(() => useHermesVoice()); await act(async () => { void h.result.current.start(); }); await flush();
      expect(h.result.current.transport).toBe("webrtc");
      await act(async () => {
        if (how === "disconnect") (sdk.cbs["onDisconnect"] as () => void)();
        else if (how === "error") (sdk.cbs["onError"] as () => void)();
        else window.dispatchEvent(new Event("pagehide"));
      }); await flush();
      expect(h.result.current.status).not.toBe("connected"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
      if (how === "pagehide") expect(sdk.endSession).toHaveBeenCalled();
      h.unmount(); await flush();
    }
  });
  it("fallback guard: WebRTC that already connected and then threw -> NO websocket attempt, error, slot released once", async () => {
    api.startVoiceSession.mockResolvedValue(RTC);
    sdk.startSession.mockImplementationOnce(async (o: Record<string, (...a: never[]) => void>) => { (o["onConnect"] as () => void)(); throw new Error("dropped after connect"); });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(sdk.startSession).toHaveBeenCalledTimes(1); expect(result.current.status).toBe("error");
    expect(api.endVoiceSession).toHaveBeenCalledTimes(1); expect(api.startVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("fallback guard: an established WebRTC call that disconnects later ends the call; no new websocket call is opened", async () => {
    vi.useFakeTimers(); api.startVoiceSession.mockResolvedValue(RTC);
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(20_000); }); await flush();
    await act(async () => { (sdk.cbs["onDisconnect"] as () => void)(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(60_000); }); await flush();
    expect(sdk.startSession).toHaveBeenCalledTimes(1); expect(api.startVoiceSession).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("idle"); expect(api.endVoiceSession).toHaveBeenCalledTimes(1);
  });
  it("one press = at most one ElevenLabs conversation: every failure path makes <= 2 connect attempts and at most one succeeds", async () => {
    const cases: Array<[string, () => void]> = [
      ["webrtc ok", () => {}],
      ["webrtc fails before connect", () => { sdk.startSession.mockImplementationOnce(async () => { throw new Error("x"); }); }],
      ["webrtc connects then throws", () => { sdk.startSession.mockImplementationOnce(async (o: Record<string, (...a: never[]) => void>) => { (o["onConnect"] as () => void)(); throw new Error("x"); }); }],
    ];
    for (const [, arrange] of cases) {
      vi.clearAllMocks(); api.startVoiceSession.mockResolvedValue(RTC);
      let opened = 0;
      sdk.startSession.mockImplementation(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; opened++; return { endSession: sdk.endSession, setMicMuted: sdk.setMicMuted }; });
      arrange();
      const h = renderHook(() => useHermesVoice());
      await act(async () => { void h.result.current.start(); void h.result.current.start(); }); await flush();
      expect(api.startVoiceSession).toHaveBeenCalledTimes(1);
      expect(sdk.startSession.mock.calls.length).toBeLessThanOrEqual(2); expect(opened).toBeLessThanOrEqual(1);
      h.unmount(); await flush();
    }
  });
});
