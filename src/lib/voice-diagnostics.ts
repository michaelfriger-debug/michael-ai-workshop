/**
 * Passive diagnostics for the browser voice call. Observes only: it never opens, closes or changes a connection.
 * Nothing sensitive is recorded: events come from a fixed list, details are short codes (no URLs, tokens, messages or
 * transcripts), and the log stays in memory in the browser (shown on screen, optionally copied by the user).
 */
export type DiagName =
  | "start" | "session_granted" | "webrtc_try" | "webrtc_failed" | "websocket_try" | "start_failed" | "connected"
  | "status" | "disconnect" | "sdk_error" | "audio_received" | "no_audio_while_speaking" | "no_audio_after_10s"
  | "mic_heard" | "mic_quiet_15s" | "autoplay_blocked" | "page_hidden" | "page_visible" | "outputs" | "end";
export type DiagEvent = { t: number; ev: DiagName; d?: string };
export type AudioState = "off" | "waiting" | "received" | "silent";
export type MicState = "off" | "waiting" | "heard" | "quiet";

const MAX_EVENTS = 40;
const DETAIL_OK = /^[A-Za-z0-9_:.,= -]{1,40}$/;
export const AUDIO_MIN = 0.01; // output/input level (0..1) that counts as sound
export const SPEAKING_SILENT_MS = 2500;
export const FIRST_AUDIO_MS = 10_000;
export const MIC_QUIET_MS = 15_000;

/** An error or a status reduced to a short, safe code. Never the message text. */
export function safeName(e: unknown): string {
  const n = (e as { name?: unknown } | null)?.name;
  return typeof n === "string" && /^[A-Za-z]{1,40}$/.test(n) ? n : "Error";
}

export function createDiagLog(now: () => number = () => Date.now()) {
  let t0 = now();
  let events: DiagEvent[] = [];
  return {
    reset() { t0 = now(); events = []; },
    add(ev: DiagName, d?: string): DiagEvent[] {
      const e: DiagEvent = { t: Math.round(((now() - t0) / 1000) * 10) / 10, ev };
      if (d !== undefined && DETAIL_OK.test(d)) e.d = d;
      events = [...events, e].slice(-MAX_EVENTS);
      return events;
    },
    list(): DiagEvent[] { return events; },
  };
}

/** Level readings while a call runs. Pure state machine: feed it the readings, it says what changed. */
export function createAudioWatch() {
  let startedAt: number | null = null;
  let speakingSince: number | null = null;
  let heardThisTurn = false, silentFlagged = false, receivedEver = false, noFirstFlagged = false;
  let micEver = false, micFlagged = false;
  return {
    tick(now: number, mode: "listening" | "speaking", out: number, inp: number, muted: boolean) {
      const events: DiagName[] = [];
      if (startedAt === null) startedAt = now;
      const outLoud = out > AUDIO_MIN;
      if (outLoud) {
        if (!receivedEver) { receivedEver = true; events.push("audio_received"); }
        heardThisTurn = true; silentFlagged = false;
      }
      if (mode === "speaking") {
        if (speakingSince === null) speakingSince = now;
        else if (now - speakingSince >= SPEAKING_SILENT_MS && !heardThisTurn && !silentFlagged) { silentFlagged = true; events.push("no_audio_while_speaking"); }
      } else { speakingSince = null; heardThisTurn = false; silentFlagged = false; }
      if (!receivedEver && !noFirstFlagged && now - startedAt >= FIRST_AUDIO_MS) { noFirstFlagged = true; events.push("no_audio_after_10s"); }
      if (!muted && inp > AUDIO_MIN && !micEver) { micEver = true; events.push("mic_heard"); }
      if (!muted && !micEver && !micFlagged && now - startedAt >= MIC_QUIET_MS) { micFlagged = true; events.push("mic_quiet_15s"); }
      const audio: AudioState = silentFlagged || (noFirstFlagged && !receivedEver) ? "silent" : receivedEver ? "received" : "waiting";
      const mic: MicState = micEver ? "heard" : micFlagged ? "quiet" : "waiting";
      return { events, audio, mic };
    },
  };
}

export const AUDIO_LABEL: Record<AudioState, string> = { off: "—", waiting: "ממתין לאודיו", received: "מתקבל אודיו ממאיה", silent: "לא מתקבל אודיו ממאיה" };
export const MIC_LABEL: Record<MicState, string> = { off: "—", waiting: "ממתין", heard: "קולט קול", quiet: "לא נקלט קול" };

/** Plain text for the "copy" button. Same safe fields as the screen. */
export function diagText(p: { transport: string | null; audio: AudioState; mic: MicState; outputs: number | null; events: DiagEvent[]; ua?: string }): string {
  const head = [
    `transport=${p.transport ?? "none"}`, `audio=${p.audio}`, `mic=${p.mic}`, `outputs=${p.outputs ?? "?"}`,
    ...(p.ua ? [`ua=${p.ua.slice(0, 120)}`] : []),
  ].join(" ");
  return [head, ...p.events.map((e) => `${e.t.toFixed(1)}s ${e.ev}${e.d ? ` ${e.d}` : ""}`)].join("\n");
}
