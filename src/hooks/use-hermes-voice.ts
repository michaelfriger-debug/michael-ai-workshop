import { useCallback, useEffect, useRef, useState } from "react";
import { probeMicrophone } from "@/lib/mic-probe";
import { createAudioWatch, createDiagLog, safeName, type AudioState, type DiagEvent, type DiagName, type MicState } from "@/lib/voice-diagnostics";
import { ApiError, VOICE_OFF_MESSAGE, endVoiceSession, extendVoiceSession, pingVoiceSession, startVoiceSession } from "@/lib/api";

const PING_EVERY_MS = 15_000;
const PING_LOST_MS = 45_000; // same grace as the server: no answer this long = the server has already freed the session

export type VoiceStatus = "idle" | "connecting" | "connected" | "error";
export type VoiceMode = "listening" | "speaking";
export type VoiceTransport = "webrtc" | "websocket";
type Live = { endSession: () => Promise<void>; setMicMuted: (m: boolean) => void; getOutputVolume?: () => number; getInputVolume?: () => number };
export type VoiceDiag = { events: DiagEvent[]; audio: AudioState; mic: MicState; outputs: number | null; visible: boolean; autoplayBlocked: boolean };
const EMPTY_DIAG: VoiceDiag = { events: [], audio: "off", mic: "off", outputs: null, visible: true, autoplayBlocked: false };
const WATCH_EVERY_MS = 500;
const level = (f?: () => number): number => { try { const v = f ? f() : 0; return typeof v === "number" && Number.isFinite(v) ? v : 0; } catch { return 0; } };

/**
 * Real-time voice conversation with the Hermes ElevenLabs agent.
 * Flow: mic probe -> POST /api/voice/session -> WebRTC (conversation token); if WebRTC fails to connect, the SAME server
 * session falls back to WebSocket (signed URL), so a fallback costs no extra daily session. No keys in the browser.
 * Before anything is reserved, the microphone is opened for real and closed again (probeMicrophone); the SDK then opens its own stream.
 * end() is idempotent and always releases the server slot; the call also ends by itself at maxSeconds.
 */
export function useHermesVoice() {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [mode, setMode] = useState<VoiceMode>("listening");
  const [seconds, setSeconds] = useState(0);
  const [maxSeconds, setMaxSeconds] = useState(180);
  const [warnAfter, setWarnAfter] = useState(1500);
  const [canExtend, setCanExtend] = useState(false);
  const [extending, setExtending] = useState(false);
  const [off, setOff] = useState(false); // the server says the service is switched off: not an error, and retrying is pointless
  const maxRef = useRef(180);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [transport, setTransport] = useState<VoiceTransport | null>(null);
  const [remainingToday, setRemainingToday] = useState<number | null>(null); // sessions left today, as the server reported at the last start
  const live = useRef<Live | null>(null);
  const run = useRef(0);
  const timer = useRef<number | null>(null);
  const pinger = useRef<number | null>(null);
  const active = useRef(false);
  const [diag, setDiag] = useState<VoiceDiag>(EMPTY_DIAG);
  const log = useRef(createDiagLog());
  const watch = useRef(createAudioWatch());
  const watcher = useRef<number | null>(null);
  const unlisten = useRef<(() => void) | null>(null);
  const modeRef = useRef<VoiceMode>("listening");
  const mutedRef = useRef(false);
  const note = useCallback((ev: DiagName, d?: string) => { const events = log.current.add(ev, d); setDiag((p) => ({ ...p, events })); }, []);
  const reserved = useRef(false); // true only after the server granted a session, so a refusal never frees someone else's slot

  const clearTimer = () => {
    if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null; }
    if (pinger.current !== null) { window.clearInterval(pinger.current); pinger.current = null; }
    if (watcher.current !== null) { window.clearInterval(watcher.current); watcher.current = null; }
    if (unlisten.current) { unlisten.current(); unlisten.current = null; }
  };

  const end = useCallback(async (next: VoiceStatus = "idle", message: string | null = null) => {
    run.current++;
    if (active.current) note("end", next);
    clearTimer();
    const c = live.current; live.current = null;
    const wasReserved = reserved.current; reserved.current = false; active.current = false;
    mutedRef.current = false; modeRef.current = "listening";
    setDiag((p) => ({ ...p, audio: "off", mic: "off" }));
    setStatus(next); setError(message); setMuted(false); setMode("listening"); setCanExtend(false); setExtending(false); setTransport(null);
    if (c) { try { await c.endSession(); } catch { /* already closed */ } }
    if (wasReserved) await endVoiceSession();
  }, [note]);

  /** Passive observers only: level readings, page visibility, output devices, blocked playback. They never touch the connection. */
  const startWatching = useCallback((my: number) => {
    const outputs = () => { void navigator.mediaDevices?.enumerateDevices?.().then((d) => {
      if (run.current !== my) return;
      const n = d.filter((x) => x.kind === "audiooutput").length; setDiag((p) => ({ ...p, outputs: n })); note("outputs", String(n));
    }).catch(() => {}); };
    outputs();
    const onVis = () => { if (run.current !== my) return; const vis = document.visibilityState !== "hidden"; setDiag((p) => ({ ...p, visible: vis })); note(vis ? "page_visible" : "page_hidden"); };
    const onRej = (ev: PromiseRejectionEvent) => { if (run.current === my && safeName(ev.reason) === "NotAllowedError") { setDiag((p) => ({ ...p, autoplayBlocked: true })); note("autoplay_blocked"); } };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("unhandledrejection", onRej);
    navigator.mediaDevices?.addEventListener?.("devicechange", outputs);
    unlisten.current = () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("unhandledrejection", onRej); navigator.mediaDevices?.removeEventListener?.("devicechange", outputs); };
    watcher.current = window.setInterval(() => {
      const c = live.current; if (!c || run.current !== my) return;
      const r = watch.current.tick(Date.now(), modeRef.current, level(c.getOutputVolume?.bind(c)), level(c.getInputVolume?.bind(c)), mutedRef.current);
      if (r.events.length) r.events.forEach((e) => note(e));
      setDiag((p) => (p.audio === r.audio && p.mic === r.mic ? p : { ...p, audio: r.audio, mic: r.mic }));
    }, WATCH_EVERY_MS);
  }, [note]);

  const start = useCallback(async () => {
    if (active.current) return;
    active.current = true;
    const my = ++run.current;
    log.current.reset(); watch.current = createAudioWatch(); modeRef.current = "listening"; mutedRef.current = false;
    setDiag({ ...EMPTY_DIAG, visible: typeof document === "undefined" || document.visibilityState !== "hidden" }); note("start");
    setStatus("connecting"); setOff(false); setError(null); setSeconds(0); setMuted(false); setMode("listening");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new ApiError("הדפדפן לא תומך במיקרופון.");
      await probeMicrophone(); // real stream opened and closed BEFORE anything is reserved or billed
      const s = await startVoiceSession();
      if (run.current !== my) { await endVoiceSession(); return; }
      reserved.current = true;
      note("session_granted", `webrtc=${s.conversationToken ? 1 : 0},ws=${s.signedUrl ? 1 : 0}`);
      setMaxSeconds(s.maxSeconds); maxRef.current = s.maxSeconds; setWarnAfter(s.warnAfterSeconds ?? 1500); setCanExtend(s.canExtend === true); setRemainingToday(typeof s.remainingToday === "number" ? s.remainingToday : null);
      const { Conversation } = await import("@elevenlabs/client");
      // Callbacks act only once a connection is established (live.current set); a failed attempt is reported by its rejected
      // promise instead, so a failed WebRTC attempt never ends the call before the WebSocket fallback runs.
      // `started` turns true the moment ElevenLabs reports a connected conversation. Fallback to WebSocket is allowed ONLY
      // while it is false: a conversation that already started (even if it then broke) is never replaced by a second one,
      // so one press can never open two ElevenLabs conversations.
      let started = false;
      const callbacks = {
        onConnect: () => { started = true; if (run.current === my) setStatus("connected"); },
        onDisconnect: () => { if (run.current === my) note("disconnect"); if (run.current === my && live.current) void end("idle"); },
        onError: () => { if (run.current === my) note("sdk_error"); if (run.current === my && live.current) void end("error", "החיבור נפסק. נסה שוב."); },
        onModeChange: ({ mode: m }: { mode: string }) => { if (run.current === my) { modeRef.current = m === "speaking" ? "speaking" : "listening"; setMode(modeRef.current); } },
        onStatusChange: ({ status: st }: { status: string }) => { if (run.current === my) note("status", String(st).slice(0, 20)); },
      };
      let conv: Live | null = null; let used: VoiceTransport | null = null;
      if (s.conversationToken) {
        note("webrtc_try");
        try { conv = await Conversation.startSession({ conversationToken: s.conversationToken, connectionType: "webrtc", ...callbacks }); used = "webrtc"; }
        catch (e) { conv = null; note("webrtc_failed", safeName(e)); }
      }
      if (!conv && !started && run.current === my && s.signedUrl) {
        note("websocket_try");
        conv = await Conversation.startSession({ signedUrl: s.signedUrl, connectionType: "websocket", ...callbacks }); used = "websocket";
      }
      if (!conv) throw new ApiError(started ? "החיבור נפסק. נסה שוב." : "לא ניתן להתחבר לשירות הקול. נסה שוב.");
      if (run.current !== my) { try { await conv.endSession(); } catch { /* ignore */ } return; }
      live.current = conv; setTransport(used);
      note("connected", used ?? undefined);
      setStatus("connected");
      startWatching(my);
      const t0 = Date.now();
      timer.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - t0) / 1000);
        setSeconds(sec);
        if (sec >= maxRef.current) void end("idle");
      }, 1000);
      // Heartbeat: keeps the server slot alive. If the server says the session is over, or nothing got through for 45 s
      // (internet lost), hang up here too, so we never keep talking on a session the server already released.
      let lastOk = Date.now();
      pinger.current = window.setInterval(() => {
        void pingVoiceSession().then((alive) => {
          if (run.current !== my) return;
          if (alive === true) lastOk = Date.now();
          else if (alive === false) void end("idle", "השיחה הסתיימה.");
          else if (Date.now() - lastOk >= PING_LOST_MS) void end("error", "החיבור לאינטרנט אבד. השיחה הסתיימה.");
        });
      }, PING_EVERY_MS);
    } catch (e) {
      if (run.current === my) { note("start_failed", safeName(e)); setOff(e instanceof ApiError && e.message === VOICE_OFF_MESSAGE); await end("error", e instanceof ApiError ? e.message : "לא ניתן להתחיל שיחה. נסה שוב."); }
    }
  }, [end, note, startWatching]);

  /** Explicit user action only (a button press). The server enforces the rules; on success the local deadline moves too. */
  const extend = useCallback(async () => {
    if (!active.current || !canExtend || extending) return;
    setExtending(true);
    try { const total = await extendVoiceSession(); maxRef.current = total; setMaxSeconds(total); setCanExtend(false); setError(null); }
    catch (e) { setError(e instanceof ApiError ? e.message : "לא ניתן להאריך את השיחה."); setCanExtend(false); }
    finally { setExtending(false); }
  }, [canExtend, extending]);

  const toggleMute = useCallback(() => {
    const c = live.current; if (!c) return;
    setMuted((m) => { c.setMicMuted(!m); mutedRef.current = !m; return !m; });
  }, []);

  useEffect(() => {
    const leave = () => { if (active.current) void end("idle"); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [end]);

  const warn = status === "connected" && maxSeconds > warnAfter && seconds >= warnAfter;
  return { status, mode, seconds, maxSeconds, muted, error, start, end: () => end("idle"), toggleMute, warn, canExtend, extending, extend, off, transport, remainingToday, diag };
}
