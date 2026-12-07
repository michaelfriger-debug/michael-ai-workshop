import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, VOICE_OFF_MESSAGE, endVoiceSession, extendVoiceSession, pingVoiceSession, startVoiceSession } from "@/lib/api";

const PING_EVERY_MS = 15_000;
const PING_LOST_MS = 45_000; // same grace as the server: no answer this long = the server has already freed the session

export type VoiceStatus = "idle" | "connecting" | "connected" | "error";
export type VoiceMode = "listening" | "speaking";
export type VoiceTransport = "webrtc" | "websocket";
type Live = { endSession: () => Promise<void>; setMicMuted: (m: boolean) => void };

/**
 * Real-time voice conversation with the Hermes ElevenLabs agent.
 * Flow: mic permission -> POST /api/voice/session -> WebRTC (conversation token); if WebRTC fails to connect, the SAME server
 * session falls back to WebSocket (signed URL), so a fallback costs no extra daily session. No keys in the browser.
 * The microphone is opened by the SDK only; a short permission probe runs only when permission was not granted yet.
 * end() is idempotent and always releases the server slot; the call also ends by itself at maxSeconds.
 */
/** Asks for the microphone only when permission is not granted yet (the SDK opens the real stream itself). */
async function ensureMicPermission() {
  let state: string | null = null;
  try { state = (await navigator.permissions?.query({ name: "microphone" as PermissionName }))?.state ?? null; } catch { state = null; }
  if (state === "granted") return;
  if (state === "denied") throw new ApiError("אין הרשאת מיקרופון. אשר אותה בהגדרות הדפדפן ונסה שוב.");
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
  catch { throw new ApiError("אין הרשאת מיקרופון. אשר אותה בהגדרות הדפדפן ונסה שוב."); }
}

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
  const reserved = useRef(false); // true only after the server granted a session, so a refusal never frees someone else's slot

  const clearTimer = () => {
    if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null; }
    if (pinger.current !== null) { window.clearInterval(pinger.current); pinger.current = null; }
  };

  const end = useCallback(async (next: VoiceStatus = "idle", message: string | null = null) => {
    run.current++;
    clearTimer();
    const c = live.current; live.current = null;
    const wasReserved = reserved.current; reserved.current = false; active.current = false;
    setStatus(next); setError(message); setMuted(false); setMode("listening"); setCanExtend(false); setExtending(false); setTransport(null);
    if (c) { try { await c.endSession(); } catch { /* already closed */ } }
    if (wasReserved) await endVoiceSession();
  }, []);

  const start = useCallback(async () => {
    if (active.current) return;
    active.current = true;
    const my = ++run.current;
    setStatus("connecting"); setOff(false); setError(null); setSeconds(0); setMuted(false); setMode("listening");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new ApiError("הדפדפן לא תומך במיקרופון.");
      await ensureMicPermission();
      const s = await startVoiceSession();
      if (run.current !== my) { await endVoiceSession(); return; }
      reserved.current = true;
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
        onDisconnect: () => { if (run.current === my && live.current) void end("idle"); },
        onError: () => { if (run.current === my && live.current) void end("error", "החיבור נפסק. נסה שוב."); },
        onModeChange: ({ mode: m }: { mode: string }) => { if (run.current === my) setMode(m === "speaking" ? "speaking" : "listening"); },
      };
      let conv: Live | null = null; let used: VoiceTransport | null = null;
      if (s.conversationToken) {
        try { conv = await Conversation.startSession({ conversationToken: s.conversationToken, connectionType: "webrtc", ...callbacks }); used = "webrtc"; }
        catch { conv = null; }
      }
      if (!conv && !started && run.current === my && s.signedUrl) {
        conv = await Conversation.startSession({ signedUrl: s.signedUrl, connectionType: "websocket", ...callbacks }); used = "websocket";
      }
      if (!conv) throw new ApiError(started ? "החיבור נפסק. נסה שוב." : "לא ניתן להתחבר לשירות הקול. נסה שוב.");
      if (run.current !== my) { try { await conv.endSession(); } catch { /* ignore */ } return; }
      live.current = conv; setTransport(used);
      setStatus("connected");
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
      if (run.current === my) { setOff(e instanceof ApiError && e.message === VOICE_OFF_MESSAGE); await end("error", e instanceof ApiError ? e.message : "לא ניתן להתחיל שיחה. נסה שוב."); }
    }
  }, [end]);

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
    setMuted((m) => { c.setMicMuted(!m); return !m; });
  }, []);

  useEffect(() => {
    const leave = () => { if (active.current) void end("idle"); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [end]);

  const warn = status === "connected" && maxSeconds > warnAfter && seconds >= warnAfter;
  return { status, mode, seconds, maxSeconds, muted, error, start, end: () => end("idle"), toggleMute, warn, canExtend, extending, extend, off, transport, remainingToday };
}
