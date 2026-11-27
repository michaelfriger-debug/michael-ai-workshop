/** Two-host Hebrew podcast: prompt + script parsing (pure, browser-safe). */
export interface PodcastLine { host: 0 | 1; text: string; /** listener interruption (not spoken) */ user?: boolean }
export type PodcastLength = "short" | "medium" | "long";
export type PodcastDynamic = "classic" | "debate" | "teacher" | "interview";
export const DYNAMICS: { id: PodcastDynamic; label: string; roles: [string, string] }[] = [
  { id: "classic", label: "קלאסי", roles: ["הסקרן", "המומחה"] },
  { id: "debate", label: "ויכוח סוער", roles: ["הנלהב / בעד", "הסקפטי / נגד"] },
  { id: "teacher", label: "מורה ותלמיד", roles: ["התלמיד הסקרן", "המורה המסביר"] },
  { id: "interview", label: "ראיון עיתונאי", roles: ["המראיין", "האורח המומחה"] },
];
export function dynamicInstructions(d: PodcastDynamic, hosts: [string, string]): string {
  switch (d) {
    case "debate": return `דינמיקה: ויכוח סוער. ${hosts[0]} נלהב ותומך בכל לב, ${hosts[1]} סקפטי ומאתגר כל טענה בקונטרה אמיתית ומנומקת ("אבל רגע, אתה מתעלם מ..."). אי-הסכמה אמיתית לאורך הפרק, בלי להגיע להסכמה מלאכותית.`;
    case "teacher": return `דינמיקה: מורה ותלמיד. ${hosts[0]} תלמיד בלי ידע מוקדם ששואל שאלות תם ועוצר להבהרת מונחים; ${hosts[1]} מורה סבלני שמסביר מושגים מסובכים בגובה העיניים עם מטפורות ודוגמאות יומיומיות.`;
    case "interview": return `דינמיקה: ראיון עיתונאי. ${hosts[0]} עיתונאי חוקר שמוביל את הראיון, שואל על הרקע ושאלות המשך לפי התשובות; ${hosts[1]} אורח מומחה שמספר מניסיונו בתחום עיסוקו, ומסיים בטיפ מעשי.`;
    default: return "";
  }
}
export const LENGTH_LINES: Record<PodcastLength, number> = { short: 16, medium: 40, long: 80 };

export function podcastPrompt(topic: string, hosts: [string, string], tone: string, length: PodcastLength, dynamic: PodcastDynamic = "classic"): string {
  const dyn = dynamicInstructions(dynamic, hosts);
  return `כתוב תסריט פודקאסט בעברית מדוברת וטבעית בנושא: "${topic}".
שני מנחים: ${hosts[0]} (שואל, מאתגר) ו-${hosts[1]} (מסביר ומנתח). טון: ${tone}.${dyn ? "\n" + dyn : ""}
בערך ${LENGTH_LINES[length]} תורות דיבור, עם פתיח וסגיר. בלי כותרות, בלי Markdown, בלי הוראות במה.
כל שורה בפורמט המדויק:
${hosts[0]}: ...
${hosts[1]}: ...`;
}

/** NotebookLM-style deep dive built from a pasted article/document. */
export function sourcePodcastPrompt(source: string, hosts: [string, string], tone: string, length: PodcastLength, dynamic: PodcastDynamic = "classic"): string {
  const dyn = dynamicInstructions(dynamic, hosts);
  return `המר את החומר המצורף לתסריט פודקאסט חי בסגנון Deep Dive, בעברית מדוברת וטבעית.
${hosts[0]}: המנחה הסקרן והמאתגר – שואל את השאלות של המאזין ומבקש הסברים פשוטים ודוגמאות.
${hosts[1]}: המומחית שקראה את החומר לעומק – מביאה תובנות ומסבירה בעזרת אנלוגיות. טון: ${tone}.${dyn ? "\n" + dyn + " (הדינמיקה גוברת על תיאורי התפקידים שלמעלה)" : ""}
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

/** Live interruption: hosts react to the listener's comment, continuing from the script so far. */
export function interruptionPrompt(lines: PodcastLine[], comment: string, hosts: [string, string], tone: string, dynamic: PodcastDynamic = "classic", listener = "מיכאל"): string {
  const dyn = dynamicInstructions(dynamic, hosts);
  const ctx = lines.slice(-12).map((l) => `${l.user ? listener : hosts[l.host]}: ${l.text}`).join("\n");
  return `אתם מנחי פודקאסט חי בעברית מדוברת: ${hosts[0]} ו-${hosts[1]}. טון: ${tone}.${dyn ? "\n" + dyn : ""}
המאזין ${listener} התפרץ לשיחה. הגיבו ישירות ובאופן אישי למה שאמר (פנו אליו בשמו), ואז חזרו בטבעיות לנושא.
כתבו 3–5 תורות דיבור בלבד. בלי כותרות, בלי Markdown, בלי הוראות במה.
כל שורה בפורמט המדויק:
${hosts[0]}: ...
${hosts[1]}: ...

השיחה עד כה:
${ctx}

${listener}: ${comment.trim()}`;
}
