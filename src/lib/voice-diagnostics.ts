/**
 * Passive diagnostics for the browser voice call. Observes only: it never opens, closes or changes a connection.
 * Nothing sensitive is recorded: events come from a fixed list, details are short codes (no URLs, tokens, messages or
 * transcripts), and the log stays in memory in the browser (shown on screen, optionally copied by the user).
 */
export type DiagName =
  | "start" | "session_granted" | "webrtc_try" | "webrtc_failed" | "websocket_try" | "start_failed" | "connected"
  | "status" | "disconnect" | "sdk_error" | "audio_received" | "no_audio_while_speaking" | "no_audio_after_10s"
  | "mic_heard" | "mic_quiet_15s" | "autoplay_blocked" | "page_hidden" | "page_visible" | "outputs" | "end"
  | "conversation" | "perm" | "net" | "chunks_arriving" | "audio_data_no_sound" | "no_chunks_while_speaking" | "no_reply_8s"
  | "msg_user" | "msg_agent" | "mic_muted" | "mic_unmuted";
export type DiagEvent = { t: number; ev: DiagName; d?: string };
export type AudioState = "off" | "waiting" | "received" | "silent";
export type MicState = "off" | "waiting" | "heard" | "quiet";

const MAX_EVENTS = 40;
const DETAIL_OK = /^[A-Za-z0-9_:.,= -]{1,40}$/;
export const AUDIO_MIN = 0.01; // output/input level (0..1) that counts as sound
export const SPEAKING_SILENT_MS = 2500;
export const FIRST_AUDIO_MS = 10_000;
export const MIC_QUIET_MS = 15_000;
export const NO_REPLY_MS = 8000;
export const DIAG_EVENT_NAMES: readonly DiagName[] = ["start","session_granted","webrtc_try","webrtc_failed","websocket_try","start_failed","connected","status","disconnect","sdk_error","audio_received","no_audio_while_speaking","no_audio_after_10s","mic_heard","mic_quiet_15s","autoplay_blocked","page_hidden","page_visible","outputs","end","conversation","perm","net","chunks_arriving","audio_data_no_sound","no_chunks_while_speaking","no_reply_8s","msg_user","msg_agent","mic_muted","mic_unmuted"];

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

/**
 * Readings while a call runs. Pure state machine: feed it the readings, it says what changed.
 * Healthy silence (it is the person's turn, nobody is expected to speak) never raises anything. A fault needs an expectation
 * that was not met: the agent was speaking and no sound arrived, or the person spoke and no reply started.
 * `chunks` counts audio packets handed to the browser by the SDK (a counter only, the audio itself is never kept).
 */
export type Reading = { now: number; mode: "listening" | "speaking"; out: number; inp: number; muted: boolean; chunks?: number };
export type ChunkMetric = "none" | "counted" | "unavailable";
export function createAudioWatch() {
  let startedAt: number | null = null;
  let speakingSince: number | null = null, chunksAtTurn = 0;
  let heardThisTurn = false, silentFlagged = false, receivedEver = false, noFirstFlagged = false, chunksEver = false;
  let micEver = false, micFlagged = false;
  let userAt: number | null = null, noReplyFlagged = false;
  return {
    userSpoke(now: number) { userAt = now; noReplyFlagged = false; },
    agentReplied() { userAt = null; },
    tick(r: Reading) {
      const { now, mode, out, inp, muted } = r, chunks = r.chunks ?? 0;
      const events: DiagName[] = [];
      if (startedAt === null) startedAt = now;
      if (chunks > 0 && !chunksEver) { chunksEver = true; events.push("chunks_arriving"); }
      const outLoud = out > AUDIO_MIN;
      if (outLoud) {
        if (!receivedEver) { receivedEver = true; events.push("audio_received"); }
        heardThisTurn = true; silentFlagged = false;
      }
      if (mode === "speaking") {
        if (userAt !== null) userAt = null; // the agent started talking: it is replying
        if (speakingSince === null) { speakingSince = now; chunksAtTurn = chunks; }
        else if (now - speakingSince >= SPEAKING_SILENT_MS && !heardThisTurn && !silentFlagged) {
          silentFlagged = true;
          // data arrives but nothing is audible = browser/device side; no data at all = the agent side or the transport
          events.push(chunks > chunksAtTurn ? "audio_data_no_sound" : chunksEver ? "no_chunks_while_speaking" : "no_audio_while_speaking");
        }
      } else { speakingSince = null; heardThisTurn = false; silentFlagged = false; }
      if (userAt !== null && !noReplyFlagged && now - userAt >= NO_REPLY_MS) { noReplyFlagged = true; events.push("no_reply_8s"); }
      if (!receivedEver && !noFirstFlagged && now - startedAt >= FIRST_AUDIO_MS) { noFirstFlagged = true; events.push("no_audio_after_10s"); }
      if (!muted && inp > AUDIO_MIN && !micEver) { micEver = true; events.push("mic_heard"); }
      if (!muted && !micEver && !micFlagged && now - startedAt >= MIC_QUIET_MS) { micFlagged = true; events.push("mic_quiet_15s"); }
      const audio: AudioState = silentFlagged || (noFirstFlagged && !receivedEver) ? "silent" : receivedEver ? "received" : "waiting";
      const mic: MicState = micEver ? "heard" : micFlagged ? "quiet" : "waiting";
      const chunkMetric: ChunkMetric = chunksEver ? "counted" : receivedEver ? "unavailable" : "none";
      return { events, audio, mic, chunkMetric };
    },
  };
}

export type Verdict = "ok" | "browser_playback" | "agent_not_sending" | "no_reply" | "no_audio" | "unknown";
export const VERDICT_LABEL: Record<Verdict, string> = {
  ok: "לא זוהתה תקלה", browser_playback: "חשד לתקלת השמעה בדפדפן/מכשיר (אודיו התקבל, לא זוהה עוצמה)", agent_not_sending: "חשד שהסוכנת לא שלחה אודיו (שרת/חיבור)",
  no_reply: "חשד: הסוכנת לא ענתה אחרי שדיברת", no_audio: "חשד: לא התקבל אודיו בכלל", unknown: "לא ידוע (חשד לתקלה, אי אפשר להבדיל)",
};
/** One verdict per call, from the events alone. The most specific fault wins; no fault event = "ok". */
export function verdictOf(events: DiagEvent[]): Verdict {
  const has = (n: DiagName) => events.some((e) => e.ev === n);
  if (has("audio_data_no_sound")) return "browser_playback";
  if (has("no_chunks_while_speaking")) return "agent_not_sending";
  if (has("no_reply_8s")) return "no_reply";
  if (has("no_audio_after_10s")) return "no_audio";
  if (has("no_audio_while_speaking")) return "unknown";
  return "ok";
}
export type Env = "android-chrome" | "android-other" | "ios" | "desktop-chrome" | "desktop-other";
/** Coarse device class only. The user-agent string itself is never stored or sent. */
export function envOf(ua: string): Env {
  const a = /Android/i.test(ua), c = /Chrome\//.test(ua) && !/(Edg|OPR|SamsungBrowser)\//.test(ua);
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (a) return c ? "android-chrome" : "android-other";
  return c ? "desktop-chrome" : "desktop-other";
}
export type VoiceReport = { callId: string; transport: "webrtc" | "websocket" | "none"; verdict: Verdict; audio: AudioState; mic: MicState; chunkMetric: ChunkMetric; outputs: number | null; visible: boolean; env: Env; seconds: number; events: DiagEvent[] };

export const AUDIO_LABEL: Record<AudioState, string> = { off: "—", waiting: "ממתין לאודיו", received: "אודיו התקבל בדפדפן (לא הוכחה שנשמע ברמקול)", silent: "לא זוהה אודיו נכנס" };
export const MIC_LABEL: Record<MicState, string> = { off: "—", waiting: "ממתין", heard: "קולט קול", quiet: "לא נקלט קול" };

/** Plain text for the "copy" button. Same safe fields as the screen. */
export function diagText(p: { transport: string | null; audio: AudioState; mic: MicState; outputs: number | null; events: DiagEvent[]; ua?: string; callId?: string; chunkMetric?: ChunkMetric }): string {
  const head = [
    ...(p.callId ? [`call=${p.callId}`] : []), `transport=${p.transport ?? "none"}`, ...(p.chunkMetric ? [`chunks=${p.chunkMetric}`] : []), `audio=${p.audio}`, `mic=${p.mic}`, `outputs=${p.outputs ?? "?"}`,
    ...(p.ua ? [`ua=${p.ua.slice(0, 120)}`] : []),
  ].join(" ");
  return [head, ...p.events.map((e) => `${e.t.toFixed(1)}s ${e.ev}${e.d ? ` ${e.d}` : ""}`)].join("\n");
}
