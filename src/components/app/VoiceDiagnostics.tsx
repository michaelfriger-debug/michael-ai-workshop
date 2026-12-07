import { useState } from "react";
import { Copy } from "lucide-react";
import { AUDIO_LABEL, MIC_LABEL, diagText } from "@/lib/voice-diagnostics";
import type { VoiceDiag } from "@/hooks/use-hermes-voice";

const TRANSPORT = { webrtc: "WebRTC (רגיל)", websocket: "WebSocket (גיבוי)" } as const;
const tone = (bad: boolean, good: boolean) => (bad ? "text-destructive" : good ? "text-foreground" : "text-muted-foreground");

/**
 * "אבחון קול": read-only panel for the browser call (mobile first). Shows the real connection type, whether audio from Maya
 * arrives, microphone level, output devices, and a short event log. Only safe codes are shown or copied; nothing is sent anywhere.
 */
export function VoiceDiagnostics({ diag, transport }: { diag: VoiceDiag; transport: "webrtc" | "websocket" | null }) {
  const [copied, setCopied] = useState(false);
  if (diag.events.length === 0) return null;
  const fell = diag.events.some((e) => e.ev === "webrtc_failed");
  const copy = async () => {
    try { await navigator.clipboard.writeText(diagText({ transport, audio: diag.audio, mic: diag.mic, outputs: diag.outputs, events: diag.events, ua: navigator.userAgent })); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <details className="rounded-lg border border-border p-3 text-start text-sm" data-testid="voice-diag">
      <summary className="min-h-11 cursor-pointer select-none py-2 font-medium">
        אבחון קול: {transport ? TRANSPORT[transport] : "לא מחובר"}{diag.audio !== "off" && <> · <span className={tone(diag.audio === "silent", diag.audio === "received")}>{AUDIO_LABEL[diag.audio]}</span></>}
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">סוג חיבור</dt><dd>{transport ? TRANSPORT[transport] : "—"}{fell ? " (WebRTC נכשל, עברנו לגיבוי)" : ""}</dd>
        <dt className="text-muted-foreground">אודיו ממאיה</dt><dd className={tone(diag.audio === "silent", diag.audio === "received")}>{AUDIO_LABEL[diag.audio]}</dd>
        <dt className="text-muted-foreground">מיקרופון</dt><dd className={tone(diag.mic === "quiet", diag.mic === "heard")}>{MIC_LABEL[diag.mic]}</dd>
        <dt className="text-muted-foreground">התקני פלט</dt><dd>{diag.outputs === null ? "—" : diag.outputs}</dd>
        <dt className="text-muted-foreground">העמוד</dt><dd className={tone(!diag.visible, false)}>{diag.visible ? "גלוי" : "ברקע (האודיו עלול להיעצר)"}</dd>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">המדידה בדפדפן בלבד, לא ברמקול. זו אינדיקציה לחשד, לא הוכחה שנשמע או לא נשמע.</p>
      {diag.autoplayBlocked && <p role="alert" className="mt-2 text-destructive">הדפדפן חסם השמעה. גע במסך ונסה שוב.</p>}
      {diag.audio === "silent" && <p role="alert" className="mt-2 text-destructive">לא מגיע אודיו ממאיה. בדוק עוצמת שיחה (לא מדיה), התקן פלט ואוזניות.</p>}
      <ol className="mt-2 max-h-40 space-y-0.5 overflow-auto rounded bg-muted p-2 text-xs" dir="ltr" aria-label="אירועי שיחה">
        {diag.events.map((e, i) => <li key={i}>{e.t.toFixed(1)}s {e.ev}{e.d ? ` ${e.d}` : ""}</li>)}
      </ol>
      <button type="button" onClick={() => void copy()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border font-medium hover:bg-accent">
        <Copy className="size-4" aria-hidden /> {copied ? "הועתק" : "העתק אבחון"}
      </button>
    </details>
  );
}
