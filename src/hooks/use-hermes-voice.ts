import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, endVoiceSession, startVoiceSession } from "@/lib/api";

export type VoiceStatus = "idle" | "connecting" | "connected" | "error";
export type VoiceMode = "listening" | "speaking";
type Live = { endSession: () => Promise<void>; setMicMuted: (m: boolean) => void };

/**
 * Real-time voice conversation with the Hermes ElevenLabs agent.
 * Flow: mic permission -> POST /api/voice/session (signed URL) -> websocket session. No keys in the browser.
 * end() is idempotent and always releases the server slot; the call also ends by itself at maxSeconds.
 */
export function useHermesVoice() {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [mode, setMode] = useState<VoiceMode>("listening");
  const [seconds, setSeconds] = useState(0);
  const [maxSeconds, setMaxSeconds] = useState(600);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef<Live | null>(null);
  const run = useRef(0);
  const timer = useRef<number | null>(null);
  const active = useRef(false);
  const reserved = useRef(false); // true only after the server granted a session, so a refusal never frees someone else's slot

  const clearTimer = () => { if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null; } };

  const end = useCallback(async (next: VoiceStatus = "idle", message: string | null = null) => {
    run.current++;
    clearTimer();
    const c = live.current; live.current = null;
    const wasReserved = reserved.current; reserved.current = false; active.current = false;
    setStatus(next); setError(message); setMuted(false); setMode("listening");
    if (c) { try { await c.endSession(); } catch { /* already closed */ } }
    if (wasReserved) await endVoiceSession();
  }, []);

  const start = useCallback(async () => {
    if (active.current) return;
    active.current = true;
    const my = ++run.current;
    setStatus("connecting"); setError(null); setSeconds(0); setMuted(false); setMode("listening");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new ApiError("הדפדפן לא תומך במיקרופון.");
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
      catch { throw new ApiError("אין הרשאת מיקרופון. אשר אותה בהגדרות הדפדפן ונסה שוב."); }
      const s = await startVoiceSession();
      if (run.current !== my) { await endVoiceSession(); return; }
      reserved.current = true;
      setMaxSeconds(s.maxSeconds);
      const { Conversation } = await import("@elevenlabs/client");
      const conv = await Conversation.startSession({
        signedUrl: s.signedUrl,
        onConnect: () => { if (run.current === my) setStatus("connected"); },
        onDisconnect: () => { if (run.current === my) void end("idle"); },
        onError: () => { if (run.current === my) void end("error", "החיבור נפסק. נסה שוב."); },
        onModeChange: ({ mode: m }) => { if (run.current === my) setMode(m === "speaking" ? "speaking" : "listening"); },
      });
      if (run.current !== my) { try { await conv.endSession(); } catch { /* ignore */ } return; }
      live.current = conv;
      setStatus("connected");
      const t0 = Date.now();
      timer.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - t0) / 1000);
        setSeconds(sec);
        if (sec >= s.maxSeconds) void end("idle");
      }, 1000);
    } catch (e) {
      if (run.current === my) await end("error", e instanceof ApiError ? e.message : "לא ניתן להתחיל שיחה. נסה שוב.");
    }
  }, [end]);

  const toggleMute = useCallback(() => {
    const c = live.current; if (!c) return;
    setMuted((m) => { c.setMicMuted(!m); return !m; });
  }, []);

  useEffect(() => {
    const leave = () => { if (active.current) void end("idle"); };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [end]);

  return { status, mode, seconds, maxSeconds, muted, error, start, end: () => end("idle"), toggleMute };
}
