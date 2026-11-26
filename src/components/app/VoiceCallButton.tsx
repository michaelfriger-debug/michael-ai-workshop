import { AudioLines, LoaderCircle, Mic, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type VoicePhase = "off" | "ready" | "listening" | "thinking" | "speaking";

const labels: Record<VoicePhase, string> = {
  off: "שיחה קולית",
  ready: "שיחה קולית · ממתין לדיבור",
  listening: "שיחה קולית · מקשיב לך",
  thinking: "שיחה קולית · מכין תשובה",
  speaking: "שיחה קולית · מקריא תשובה",
};

export function VoiceCallButton({ phase, onToggle }: { phase: VoicePhase; onToggle: () => void }) {
  const Icon = phase === "thinking" ? LoaderCircle : phase === "speaking" ? Volume2 : phase === "listening" ? Mic : AudioLines;
  return (
    <Button type="button" variant="ghost" size="icon" onClick={onToggle}
      aria-label={phase === "off" ? "שיחה קולית" : "כבה שיחה קולית"}
      aria-pressed={phase !== "off"} aria-describedby="voice-call-status"
      title={`${labels[phase]}${phase !== "off" ? " — לחץ לכיבוי" : ""}`}
      data-voice-phase={phase} className={cn("size-11 shrink-0 p-0",
        phase === "off" && "text-muted-foreground",
        (phase === "ready" || phase === "listening") && "bg-voice-listening/15 text-voice-listening hover:bg-voice-listening/20",
        phase === "thinking" && "bg-voice-thinking/15 text-voice-thinking hover:bg-voice-thinking/20",
        phase === "speaking" && "bg-voice-speaking/15 text-voice-speaking hover:bg-voice-speaking/20")}>
      <Icon className={phase === "thinking" ? "motion-safe:animate-spin" : phase === "listening" || phase === "speaking" ? "motion-safe:animate-pulse" : ""} />
      <span id="voice-call-status" role="status" aria-live="polite" className="sr-only">{labels[phase]}</span>
    </Button>
  );
}