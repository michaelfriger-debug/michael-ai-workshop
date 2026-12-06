import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { prepareServerSpeech, splitServerSpeech, chunkServerSpeech } from "@/lib/serverSpeech";
import { speak as browserSpeak, stopSpeaking } from "@/lib/voice";

const TIMEOUT_MS = 20_000;
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
let dailyLimitToastShown = false;

class TtsError extends Error { constructor(public code: string) { super(code); } }

/**
 * Speaks text with server TTS (POST /api/tts → audio/mpeg) through one reusable Audio element.
 * Falls back to browser speechSynthesis on any failure. speak() resolves when playback ends; stop() leaves it pending.
 */
export function useServerSpeech() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const finishRef = useRef<(() => void) | null>(null);

  const getAudio = () => {
    if (!audioRef.current && typeof Audio !== "undefined") audioRef.current = new Audio();
    return audioRef.current;
  };

  /** Call inside a user click so mobile browsers allow later autoplay. */
  const unlock = useCallback(() => {
    const a = getAudio();
    if (!a) return;
    try { a.src = SILENT_WAV; const p = a.play(); if (p) p.then(() => a.pause()).catch(() => {}); } catch { /* ignore */ }
  }, []);

  const stop = useCallback(() => {
    runRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    const a = audioRef.current;
    if (a) { try { a.pause(); } catch { /* ignore */ } a.onended = null; a.onerror = null; }
    stopSpeaking();
    finishRef.current = null; // stopped playback never resolves, so callers don't resume the loop
  }, []);

  /** persona: optional War Room speaker name; the server maps it to a fixed voice (unknown names are refused there). */
  const speak = useCallback((md: string, opts?: { persona?: string; maxChars?: number }): Promise<void> => {
    stop();
    const run = runRef.current;
    // Long text (War Room verdict) is read in full: cut into server-sized pieces, played in order.
    const max = Math.min(Math.max(opts?.maxChars ?? 600, 600), 2000);
    const text = prepareServerSpeech(md, max);
    const parts = max > 600 ? chunkServerSpeech(splitServerSpeech(text)) : splitServerSpeech(text);
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; if (finishRef.current === finish) finishRef.current = null; resolve(); };
      finishRef.current = finish;
      if (!parts.length) { finish(); return; }
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
      const fetchPart = async (part: string): Promise<Blob> => {
        const res = await fetch("/api/tts", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(opts?.persona ? { text: part, persona: opts.persona } : { text: part }), signal: ctrl.signal });
        console.info("[tts] server", res.status);
        if (res.status !== 200) {
          let code = `http_${res.status}`;
          try { const j = await res.json() as { error?: unknown }; if (typeof j.error === "string") code = j.error; } catch { /* ignore */ }
          throw new TtsError(code);
        }
        return res.blob();
      };
      const requests = parts.map(fetchPart);
      requests.forEach((r) => r.catch(() => {}));
      const fallback = (err: unknown) => {
        if (run !== runRef.current) return;
        clearTimeout(timer);
        ctrl.abort();
        console.info("[tts] fallback", err instanceof TtsError ? err.code : err instanceof Error ? err.message || err.name : String(err));
        if (err instanceof TtsError && err.code === "daily_limit" && !dailyLimitToastShown) {
          dailyLimitToastShown = true;
          toast("המכסה היומית של הקול נגמרה, עובר לקול הרגיל");
        }
        browserSpeak(md, () => { if (run === runRef.current) finish(); });
      };
      const play = (blob: Blob) => new Promise<void>((ok, fail) => {
        const a = getAudio();
        if (!a) { fail(new Error("no_audio")); return; }
        const url = URL.createObjectURL(blob);
        const cleanup = () => { a.onended = null; a.onerror = null; URL.revokeObjectURL(url); };
        a.onended = () => { cleanup(); ok(); };
        a.onerror = () => { cleanup(); fail(new Error("play")); };
        a.src = url;
        const p = a.play();
        if (p) p.catch((e) => { cleanup(); fail(e); });
      });
      (async () => {
        try {
          for (const req of requests) {
            const blob = await req;
            if (run !== runRef.current) return;
            await play(blob);
            if (run !== runRef.current) return;
          }
          clearTimeout(timer);
          abortRef.current = null;
          finish();
        } catch (e) { fallback(e); }
      })();
    });
  }, [stop]);

  useEffect(() => () => stop(), [stop]);
  return { speak, stop, unlock };
}
