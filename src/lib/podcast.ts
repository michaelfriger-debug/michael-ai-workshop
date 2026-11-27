/** Two-host Hebrew podcast: prompt + script parsing (pure, browser-safe). */
export interface PodcastLine { host: 0 | 1; text: string }
export type PodcastLength = "short" | "medium" | "long";
export const LENGTH_LINES: Record<PodcastLength, number> = { short: 16, medium: 40, long: 80 };

export function podcastPrompt(topic: string, hosts: [string, string], tone: string, length: PodcastLength): string {
  return `כתוב תסריט פודקאסט בעברית מדוברת וטבעית בנושא: "${topic}".
שני מנחים: ${hosts[0]} (שואל, מאתגר) ו-${hosts[1]} (מסביר ומנתח). טון: ${tone}.
בערך ${LENGTH_LINES[length]} תורות דיבור, עם פתיח וסגיר. בלי כותרות, בלי Markdown, בלי הוראות במה.
כל שורה בפורמט המדויק:
${hosts[0]}: ...
${hosts[1]}: ...`;
}

/** NotebookLM-style deep dive built from a pasted article/document. */
export function sourcePodcastPrompt(source: string, hosts: [string, string], tone: string, length: PodcastLength): string {
  return `המר את החומר המצורף לתסריט פודקאסט חי בסגנון Deep Dive, בעברית מדוברת וטבעית.
${hosts[0]}: המנחה הסקרן והמאתגר – שואל את השאלות של המאזין ומבקש הסברים פשוטים ודוגמאות.
${hosts[1]}: המומחית שקראה את החומר לעומק – מביאה תובנות ומסבירה בעזרת אנלוגיות. טון: ${tone}.
פתיח עם Hook, פירוק 2–3 הנקודות המרכזיות והמפתיעות בחומר, וסגיר עם מסקנה מעשית. הישאר נאמן לחומר ואל תמציא עובדות.
בערך ${LENGTH_LINES[length]} תורות דיבור. בלי כותרות, בלי Markdown, בלי הוראות במה.
כל שורה בפורמט המדויק:
${hosts[0]}: ...
${hosts[1]}: ...

החומר:
"""
${source.trim()}
"""`;
}

export function parseScript(raw: string, hosts: [string, string]): PodcastLine[] {
  const out: PodcastLine[] = [];
  for (const line of raw.split("\n")) {
    const t = line.replace(/[*_#>]/g, "").trim();
    const m = t.match(/^([^:：]{1,30})[:：]\s*(.+)$/);
    if (!m) { if (t && out.length) out[out.length - 1]!.text += " " + t; continue; }
    const name = m[1]!.trim();
    const host = name.includes(hosts[1]) ? 1 : name.includes(hosts[0]) ? 0 : null;
    if (host === null) continue;
    out.push({ host, text: m[2]!.trim() });
  }
  return out;
}

export function estimateMinutes(lines: PodcastLine[]): number {
  const words = lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0);
  return Math.max(1, Math.round(words / 140));
}
