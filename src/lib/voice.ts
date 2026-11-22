/** Browser text-to-speech for Hebrew replies (no server, no keys). */
export function speechText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}|[-*+>]|\d+\.)\s+/gm, "")
    .replace(/[*_~|]+/g, "")
    .replace(/^📄 .*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

let token = 0;
export function stopSpeaking() {
  token++;
  if (canSpeak()) window.speechSynthesis.cancel();
}

/** Speaks text sentence by sentence; calls onEnd once when finished or stopped by error. */
export function speak(md: string, onEnd?: () => void) {
  if (!canSpeak()) { onEnd?.(); return; }
  stopSpeaking();
  const my = token;
  const parts = speechText(md).match(/[^.!?。\n]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const voice = window.speechSynthesis.getVoices().find((v) => /^he(?:-|$)/i.test(v.lang));
  const say = (i: number) => {
    if (my !== token) return;
    const t = parts[i];
    if (!t) { onEnd?.(); return; }
    const u = new SpeechSynthesisUtterance(t);
    u.lang = "he-IL";
    if (voice) u.voice = voice;
    u.onend = () => say(i + 1);
    u.onerror = () => { if (my === token) onEnd?.(); };
    window.speechSynthesis.speak(u);
  };
  say(0);
}
