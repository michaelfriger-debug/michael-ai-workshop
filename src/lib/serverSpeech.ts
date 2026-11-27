import { speechText } from "@/lib/voice";

/** Removes code blocks and links, then trims to `max` chars ending at a sentence boundary. */
export function prepareServerSpeech(md: string, max = 600): string {
  const cleaned = speechText(
    md
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<?https?:\/\/[^\s>)]+>?/g, " ")
      .replace(/\bwww\.[^\s)]+/g, " "),
  );
  if (cleaned.length <= max) return cleaned;
  const cut = cleaned.slice(0, max);
  const ends = [...cut.matchAll(/[.!?…](?=\s|$)/g)];
  const last = ends[ends.length - 1];
  return last && last.index !== undefined && last.index > 0 ? cut.slice(0, last.index + 1).trim() : cut.trim();
}

/** Splits into at most two parts: the first sentence (up to ~150 chars) and the rest. */
export function splitServerSpeech(text: string, firstMax = 150): string[] {
  const t = text.trim();
  if (!t) return [];
  const m = t.match(/^.*?[.!?…](?=\s|$)/s);
  let first = m && m[0].length <= firstMax ? m[0] : "";
  if (!first) {
    if (t.length <= firstMax) return [t];
    const sp = t.lastIndexOf(" ", firstMax);
    first = t.slice(0, sp > 0 ? sp : firstMax);
  }
  const rest = t.slice(first.length).trim();
  return rest ? [first.trim(), rest] : [first.trim()];
}
