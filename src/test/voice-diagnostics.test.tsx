import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAudioWatch, createDiagLog, diagText, envOf, safeName, verdictOf } from "@/lib/voice-diagnostics";
import { VoiceDiagnostics } from "@/components/app/VoiceDiagnostics";

describe("diagnostic log (safe by construction)", () => {
  it("keeps only short codes: URLs, tokens and messages are dropped", () => {
    const l = createDiagLog(() => 0);
    l.add("webrtc_failed", "NotAllowedError");
    l.add("status", "wss://x.y/z?token=abc");
    l.add("status", "eyJhbGciOiJIUzI1NiJ9.aaaa.bbbb token here too long to be a code at all");
    const ev = l.list();
    expect(ev[0]!.d).toBe("NotAllowedError");
    expect(ev[1]!.d).toBeUndefined(); expect(ev[2]!.d).toBeUndefined();
    expect(JSON.stringify(ev)).not.toMatch(/token|wss|eyJ/);
  });
  it("safeName reduces any error to a name, never its message", () => {
    expect(safeName(new DOMException("secret https://a/b?k=1", "NotAllowedError"))).toBe("NotAllowedError");
    expect(safeName(new Error("wss://host?token=1"))).toBe("Error");
    expect(safeName("x")).toBe("Error"); expect(safeName(null)).toBe("Error");
  });
  it("is capped at 40 events and stamps seconds from the start", () => {
    let now = 0; const l = createDiagLog(() => now);
    for (let i = 0; i < 60; i++) { now = i * 1000; l.add("outputs", String(i)); }
    expect(l.list()).toHaveLength(40); expect(l.list().at(-1)!.t).toBe(59);
  });
  it("copy text carries the safe fields only", () => {
    const t = diagText({ transport: "webrtc", audio: "received", mic: "heard", outputs: 2, events: [{ t: 1.2, ev: "connected", d: "webrtc" }] });
    expect(t).toContain("transport=webrtc"); expect(t).toContain("1.2s connected webrtc");
  });
});

describe("audio watch", () => {
  it("received once the agent level rises", () => {
    const w = createAudioWatch();
    expect(w.tick({ now: 0, mode: "listening", out: 0, inp: 0, muted: false }).audio).toBe("waiting");
    const r = w.tick({ now: 500, mode: "speaking", out: 0.3, inp: 0, muted: false });
    expect(r.audio).toBe("received"); expect(r.events).toContain("audio_received");
  });
  it("agent speaking >2.5 s with level 0 = no audio reaches the browser (reported once, clears when sound arrives)", () => {
    const w = createAudioWatch(); w.tick({ now: 0, mode: "speaking", out: 0, inp: 0, muted: false });
    expect(w.tick({ now: 2400, mode: "speaking", out: 0, inp: 0, muted: false }).events).toEqual([]);
    const r = w.tick({ now: 2600, mode: "speaking", out: 0, inp: 0, muted: false }); expect(r.audio).toBe("silent"); expect(r.events).toEqual(["no_audio_while_speaking"]);
    expect(w.tick({ now: 3200, mode: "speaking", out: 0, inp: 0, muted: false }).events).toEqual([]);
    expect(w.tick({ now: 3700, mode: "speaking", out: 0.2, inp: 0, muted: false }).audio).toBe("received");
  });
  it("nothing for 10 s after connecting is reported as no audio", () => {
    const w = createAudioWatch(); w.tick({ now: 0, mode: "listening", out: 0, inp: 0, muted: false });
    const r = w.tick({ now: 10_100, mode: "listening", out: 0, inp: 0, muted: false }); expect(r.audio).toBe("silent"); expect(r.events).toContain("no_audio_after_10s");
  });
  it("microphone: heard, or quiet after 15 s (never while muted)", () => {
    const a = createAudioWatch(); a.tick({ now: 0, mode: "listening", out: 0, inp: 0, muted: false });
    expect(a.tick({ now: 1000, mode: "listening", out: 0, inp: 0.4, muted: false }).mic).toBe("heard");
    const b = createAudioWatch(); b.tick({ now: 0, mode: "listening", out: 0, inp: 0, muted: false });
    expect(b.tick({ now: 15_100, mode: "listening", out: 0, inp: 0, muted: false }).mic).toBe("quiet");
    const c = createAudioWatch(); c.tick({ now: 0, mode: "listening", out: 0, inp: 0, muted: true });
    expect(c.tick({ now: 16_000, mode: "listening", out: 0, inp: 0, muted: true }).mic).toBe("waiting");
  });
});

describe("fault vs healthy silence", () => {
  const T = (w: ReturnType<typeof createAudioWatch>, now: number, mode: "listening" | "speaking", out: number, chunks: number) => w.tick({ now, mode, out, inp: 0, muted: false, chunks });
  it("listening with nothing arriving is NOT a fault (it is the person's turn)", () => {
    const w = createAudioWatch(); T(w, 0, "speaking", 0.4, 5); T(w, 500, "listening", 0, 5);
    const r = T(w, 9000, "listening", 0, 5); expect(r.events).toEqual([]); expect(r.audio).toBe("received");
  });
  it("speaking, packets keep arriving, level 0: browser/device playback problem", () => {
    const w = createAudioWatch(); T(w, 0, "listening", 0, 0); T(w, 100, "speaking", 0, 1);
    const r = T(w, 2800, "speaking", 0, 9); expect(r.events).toEqual(["chunks_arriving", "audio_data_no_sound"].filter((e) => r.events.includes(e as never)));
    expect(r.events).toContain("audio_data_no_sound"); expect(verdictOf([{ t: 1, ev: "audio_data_no_sound" }])).toBe("browser_playback");
  });
  it("speaking and no packets at all (after packets were counted before): the agent/transport is not sending", () => {
    const w = createAudioWatch(); T(w, 0, "speaking", 0.4, 3); T(w, 500, "listening", 0, 3); T(w, 600, "speaking", 0, 3);
    const r = T(w, 3300, "speaking", 0, 3); expect(r.events).toContain("no_chunks_while_speaking"); expect(verdictOf([{ t: 1, ev: "no_chunks_while_speaking" }])).toBe("agent_not_sending");
  });
  it("packet counter never seen: the metric is reported as unavailable, not as a fault source", () => {
    const w = createAudioWatch(); const r = T(w, 0, "speaking", 0.5, 0); expect(r.chunkMetric).toBe("unavailable");
    const w2 = createAudioWatch(); T(w2, 0, "speaking", 0, 0); expect(T(w2, 3000, "speaking", 0, 0).events).toEqual(["no_audio_while_speaking"]);
    expect(verdictOf([{ t: 1, ev: "no_audio_while_speaking" }])).toBe("unknown");
  });
  it("the person spoke and the agent did not answer within 8 s = no reply; an answer cancels it", () => {
    const w = createAudioWatch(); T(w, 0, "listening", 0, 0); w.userSpoke(1000);
    expect(T(w, 8900, "listening", 0, 0).events).toEqual([]);
    expect(T(w, 9100, "listening", 0, 0).events).toContain("no_reply_8s");
    const w2 = createAudioWatch(); T(w2, 0, "listening", 0, 0); w2.userSpoke(1000); w2.agentReplied();
    expect(T(w2, 20_000, "listening", 0, 0).events).not.toContain("no_reply_8s");
    expect(verdictOf([])).toBe("ok"); expect(verdictOf([{ t: 1, ev: "no_reply_8s" }])).toBe("no_reply");
  });
  it("device class only: the user-agent string is not kept", () => {
    expect(envOf("Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36")).toBe("android-chrome");
    expect(envOf("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 SamsungBrowser/24.0 Chrome/117.0 Mobile Safari/537.36")).toBe("android-other");
    expect(envOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe("ios");
  });
});

describe("VoiceDiagnostics panel", () => {
  const base = { events: [{ t: 0, ev: "start" as const }], audio: "silent" as const, mic: "quiet" as const, outputs: 1, visible: true, autoplayBlocked: false, callId: "", chunkMetric: "none" as const };
  it("renders nothing before a call", () => { const { container } = render(<VoiceDiagnostics diag={{ ...base, events: [] }} transport={null} />); expect(container).toBeEmptyDOMElement(); });
  it("shows the real connection type, the silent warning and a fallback note", () => {
    render(<VoiceDiagnostics diag={{ ...base, events: [{ t: 1, ev: "webrtc_failed", d: "Error" }, { t: 2, ev: "connected", d: "websocket" }], autoplayBlocked: true }} transport="websocket" />);
    expect(screen.getAllByText(/WebSocket \(גיבוי\)/).length).toBeGreaterThan(0);
    expect(screen.getByText(/WebRTC נכשל/)).toBeInTheDocument();
    expect(screen.getByText(/לא מגיע אודיו ממאיה/)).toBeInTheDocument();
    expect(screen.getByText(/הדפדפן חסם השמעה/)).toBeInTheDocument();
  });
  it("copy button writes safe text to the clipboard", async () => {
    const writeText = vi.fn(async () => {}); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<VoiceDiagnostics diag={base} transport="webrtc" />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /העתק אבחון/ })); });
    expect(writeText).toHaveBeenCalledTimes(1); expect(String((writeText.mock.calls[0] as unknown[])[0])).toContain("transport=webrtc");
  });
});

const api = vi.hoisted(() => ({ startVoiceSession: vi.fn(), endVoiceSession: vi.fn(async () => {}), pingVoiceSession: vi.fn(async () => true as boolean | null), extendVoiceSession: vi.fn(async () => 3600) }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api }));
const sdk = vi.hoisted(() => ({ cbs: {} as Record<string, (...a: never[]) => void>, out: 0, startSession: vi.fn(), endSession: vi.fn(async () => {}) }));
vi.mock("@elevenlabs/client", () => ({ Conversation: { startSession: sdk.startSession } }));
import { useHermesVoice } from "@/hooks/use-hermes-voice";

const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
describe("hook diagnostics (observation only)", () => {
  beforeEach(() => {
    vi.clearAllMocks(); sdk.out = 0;
    api.pingVoiceSession.mockResolvedValue(true);
    api.startVoiceSession.mockResolvedValue({ conversationToken: "tok", signedUrl: "wss://x/y", maxSeconds: 600, remainingToday: 4 });
    sdk.startSession.mockImplementation(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; return { endSession: sdk.endSession, setMicMuted: vi.fn(), getOutputVolume: () => sdk.out, getInputVolume: () => 0 }; });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })), enumerateDevices: vi.fn(async () => [{ kind: "audiooutput" }, { kind: "audioinput" }]) } });
  });
  afterEach(() => { vi.useRealTimers(); });
  const names = (r: { current: ReturnType<typeof useHermesVoice> }) => r.current.diag.events.map((e) => e.ev);

  it("WebRTC success: logs the attempt and the real transport; no fallback", async () => {
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.transport).toBe("webrtc"); expect(sdk.startSession).toHaveBeenCalledTimes(1);
    expect(names(result)).toEqual(expect.arrayContaining(["start", "session_granted", "webrtc_try", "connected", "outputs"]));
    expect(names(result)).not.toContain("websocket_try");
    expect(result.current.diag.outputs).toBe(1);
    expect(JSON.stringify(result.current.diag)).not.toMatch(/tok|wss/);
  });
  it("WebRTC fails before the call starts: logged, then the same WebSocket fallback as before", async () => {
    sdk.startSession.mockRejectedValueOnce(new DOMException("m", "NotAllowedError"));
    sdk.startSession.mockImplementationOnce(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; return { endSession: sdk.endSession, setMicMuted: vi.fn() }; });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    expect(result.current.transport).toBe("websocket");
    expect(result.current.diag.events.find((e) => e.ev === "webrtc_failed")?.d).toBe("NotAllowedError");
    expect(names(result)).toEqual(expect.arrayContaining(["webrtc_try", "webrtc_failed", "websocket_try", "connected"]));
  });
  it("agent speaks but no audio level arrives: flagged as silent; sound clears it", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    act(() => { (sdk.cbs["onModeChange"] as (p: { mode: string }) => void)({ mode: "speaking" }); });
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(result.current.diag.audio).toBe("silent"); expect(names(result)).toContain("no_audio_while_speaking");
    sdk.out = 0.4; await act(async () => { vi.advanceTimersByTime(1000); });
    expect(result.current.diag.audio).toBe("received");
  });
  it("blocked playback (NotAllowedError rejection) and page-hidden are recorded; listeners are removed at the end", async () => {
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    const ev = new Event("unhandledrejection") as Event & { reason?: unknown }; ev.reason = new DOMException("x", "NotAllowedError");
    act(() => { window.dispatchEvent(ev); }); expect(result.current.diag.autoplayBlocked).toBe(true);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); }); expect(result.current.diag.visible).toBe(false); expect(names(result)).toContain("page_hidden");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { await result.current.end(); });
    const before = result.current.diag.events.length;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); }); expect(result.current.diag.events.length).toBe(before);
  });
  it("a missing level API (old SDK) never breaks the call", async () => {
    vi.useFakeTimers();
    sdk.startSession.mockImplementation(async (o: Record<string, (...a: never[]) => void>) => { sdk.cbs = o; return { endSession: sdk.endSession, setMicMuted: vi.fn() }; });
    const { result } = renderHook(() => useHermesVoice());
    await act(async () => { void result.current.start(); }); await flush();
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(result.current.status).toBe("connected");
  });
});
