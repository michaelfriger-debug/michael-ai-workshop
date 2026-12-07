import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { VoicePhase } from "./VoiceCallButton";

const caption: Record<Exclude<VoicePhase, "off">, string> = {
  ready: "מחכה שתדבר", listening: "מקשיב לך", thinking: "חושב…", speaking: "מדבר",
};

/** Inline animated face for voice calls; mouth follows a speaking rhythm, not real audio analysis. */
export function VoiceAvatar({ phase }: { phase: VoicePhase }) {
  const [mouth, setMouth] = useState(0.1);
  const [blink, setBlink] = useState(false);
  useEffect(() => {
    if (phase !== "speaking") { setMouth(phase === "listening" ? 0.15 : 0.08); return; }
    const id = window.setInterval(() => setMouth(0.15 + Math.random() * 0.85), 110);
    return () => window.clearInterval(id);
  }, [phase]);
  useEffect(() => {
    const id = window.setInterval(() => { setBlink(true); window.setTimeout(() => setBlink(false), 140); }, 3800);
    return () => window.clearInterval(id);
  }, []);
  if (phase === "off") return null;
  const tilt = phase === "thinking" ? -6 : phase === "listening" ? 3 : 0;
  return (
    <div data-testid="voice-avatar" className="mb-2 flex items-center gap-3 rounded-2xl border border-border bg-muted/40 p-2">
      <svg viewBox="0 0 100 100" className={cn("size-20 shrink-0 rounded-full bg-linear-to-b from-sky-200 to-indigo-300 ring-4 transition",
        phase === "speaking" ? "ring-voice-speaking/50" : phase === "thinking" ? "ring-voice-thinking/40" : "ring-voice-listening/40")} aria-hidden>
        <g style={{ transform: `rotate(${tilt}deg)`, transformOrigin: "50px 60px", transition: "transform .4s" }}>
          <rect x="40" y="70" width="20" height="18" fill="#e9b48f" />
          <ellipse cx="50" cy="50" rx="26" ry="30" fill="#f2c29c" />
          <path d="M24 44 Q26 16 50 18 Q76 16 76 44 Q70 30 50 30 Q32 30 24 44Z" fill="#3b2a20" />
          {[39, 61].map((x) => (
            <g key={x}>
              <ellipse cx={x} cy="48" rx="4.5" ry={blink ? 0.6 : 4} fill="#fff" />
              {!blink && <circle cx={x + (phase === "thinking" ? 1.5 : 0)} cy={phase === "thinking" ? 46 : 48.5} r="2.3" fill="#1f2937" />}
            </g>
          ))}
          <path d={`M35 ${phase === "thinking" ? 39 : 40} Q39 37 43 40 M57 40 Q61 37 65 ${phase === "thinking" ? 38 : 40}`} stroke="#3b2a20" strokeWidth="1.6" fill="none" />
          <ellipse cx="50" cy="66" rx={6 + mouth * 2} ry={1 + mouth * 6} fill="#7a2e2e" style={{ transition: "all .08s" }} />
        </g>
      </svg>
      <div className="min-w-0">
        <p className="text-sm font-semibold">הרמס</p>
        <p className="text-xs text-muted-foreground">{caption[phase]}</p>
      </div>
    </div>
  );
}
