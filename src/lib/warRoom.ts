// War Room: three personas debate a dilemma. Pure helpers (no network).
export type PersonaId = "maverick" | "skeptic" | "strategist";
export type Intensity = "calm" | "heated";
export interface Persona { id: PersonaId; name: string; role: string; color: string; brief: string; style: string }
export interface DebateLine {
  persona: PersonaId | "ceo"; text: string; round: number;
  /** Set when the model router answered: which model, what it actually cost, and the id used for a rating. */
  meta?: { turnId?: string | undefined; model?: string | undefined; costUsd?: number | undefined; costBasis?: string | undefined; fallbackFrom?: string | null | undefined };
}
/** The router role of a turn: openings, crossfire, the verdict, follow-up questions. */
export function consultRole(persona: PersonaId, round: number): "opening" | "critique" | "verdict" | "followup" {
  if (round >= 4) return "followup";
  if (round === 1) return "opening";
  return persona === "strategist" ? "verdict" : "critique";
}

export const PERSONAS: Persona[] = [
  { id: "maverick", name: "אריאל", role: "צמיחה ושיווק", color: "emerald", brief: "אופטימי ונועז, מזהה הזדמנויות, חושב בגדול ומציע רעיונות יצירתיים וויראליים.", style: "מדבר מהר ובאנרגיה, משפטים קצרים וחדים, משתמש בדוגמה מוחשית או בדימוי מהשוק, ותמיד מציע צעד ראשון שאפשר לעשות כבר השבוע." },
  { id: "skeptic", name: "דן", role: "הסמנכ״ל הסקפטי", color: "rose", brief: "מאתגר, מחפש חורים, מזהיר מסיכונים כספיים, רגולטוריים, תדמיתיים ותגובת מתחרים.", style: "יבש וענייני, שואל שאלה קשה אחת שאין עליה תשובה עדיין, דורש מספר או הוכחה, ומסמן בבירור מה יגרום לו לשנות דעה." },
  { id: "strategist", name: "רונית", role: "האסטרטגית", color: "sky", brief: "מגשרת, שוקלת עלות מול תועלת ומגיעה להכרעה מאוזנת וברורה.", style: "רגועה ומסודרת, מפרידה בין עובדות להנחות, מזכירה בשמם את הטיעון הכי חזק של כל צד, ומתרגמת מחלוקת לניסוי קטן שאפשר למדוד." },
];

/** Speaking order: opening (3), crossfire (maverick, skeptic), verdict (strategist). */
export const SCHEDULE: { persona: PersonaId; round: number }[] = [
  { persona: "maverick", round: 1 }, { persona: "skeptic", round: 1 }, { persona: "strategist", round: 1 },
  { persona: "maverick", round: 2 }, { persona: "skeptic", round: 2 },
  { persona: "strategist", round: 3 },
];
export const ROUND_LABELS: Record<number, string> = { 1: "עמדות פתיחה", 2: "התקפה והגנה", 3: "פסיקת האסטרטגית", 4: "שאלות המשך" };
/** Extra round after a verdict: one more crossfire (maverick, skeptic) and a fresh verdict. */
export const EXTRA_ROUND_FROM = 3;

export const personaById = (id: PersonaId) => PERSONAS.find((p) => p.id === id)!;

export function systemPrompt(p: Persona, intensity: Intensity, round: number, taskOverride?: string): string {
  const tone = intensity === "heated" ? "סגנון חריף, תקיף ומתפרץ – אבל בלי עלבונות אישיים." : "סגנון מקצועי, רגוע ומנומק.";
  const task = taskOverride ? taskOverride : round === 1
    ? "הצג עמדת פתיחה חדה: טענה מרכזית אחת, נימוק קונקרטי אחד מהעולם של הדילמה, וסיכון או הזדמנות אחת שהאחרים עלולים לפספס."
    : round === 2
      ? "בחר טענה אחת ספציפית שאחד האחרים אמר, פנה אליו בשמו, וענה עליה ישירות: הפרך אותה או הודה בחלק שנכון בה ושנה את עמדתך בהתאם. אל תחזור על מה שכבר נאמר."
      : "סכם והכרע על סמך מה שנאמר בדיון בלבד. כתוב בדיוק שלושה חלקים בכותרות: '## השורה התחתונה' (המלצה חד-משמעית במשפט אחד או שניים, ולמה), '## הזדמנויות מול סיכונים' (טבלת Markdown עם שתי עמודות, 3 שורות לכל היותר), '## צעדים מיידיים' (רשימה ממוספרת של 3 צעדים, לכל צעד מדד הצלחה ומועד בדיקה).";
  const length = round === 3 ? "" : " ענה ב-2 עד 4 משפטים בלבד.";
  const honesty = " אל תמציא נתונים: אם אתה משתמש במספר שאינו מופיע בדילמה, כתוב במפורש שזו הערכה. בלי משפטי מילוי כלליים.";
  const voice = ` סגנון הדיבור הקבוע שלך: ${p.style} אל תפתח באותה מילה או באותו משפט שכבר פתחת בהם קודם, ואל תחזור על טיעון שכבר אמרת – חדש או העמק.`;
  return `אתה ${p.name}, ${p.role} בישיבת הנהלה. ${p.brief}${voice} ${tone} ${task}${length}${honesty} כתוב בעברית, בגוף ראשון, בלי להציג את עצמך ובלי לכתוב בשם אחרים.`;
}

/** Turns the transcript so far into one user message the next speaker answers. */
export function transcriptPrompt(dilemma: string, lines: DebateLine[]): string {
  const log = lines.map((l) => `${l.persona === "ceo" ? "המנכ״ל (התערבות)" : personaById(l.persona).name}: ${l.text}`).join("\n\n");
  return `הדילמה: ${dilemma}${log ? `\n\nהדיון עד כה:\n${log}` : ""}`;
}

export function briefToText(dilemma: string, lines: DebateLine[]): string {
  const verdict = lines.filter((l) => l.persona === "strategist" && l.round === 3).at(-1)?.text ?? "";
  return `פרוטוקול חדר ההתייעצות\nהדילמה: ${dilemma}\n\n${verdict}`;
}

/** What is read aloud for a reply. The verdict is read in full except its table (a table read aloud is noise and costs quota). */
export function speechForLine(line: DebateLine): { text: string; maxChars: number } {
  if (line.persona === "strategist" && line.round === 3) {
    const text = line.text.split("\n").filter((l) => !/^\s*\|/.test(l)).join("\n").replace(/\n{3,}/g, "\n\n");
    return { text, maxChars: 1800 };
  }
  return { text: line.text, maxChars: 600 };
}

/** A follow-up question from the user to one persona, answered in character with the whole debate as context. */
export const FOLLOW_UP_TASK = "המנכ״ל שואל אותך שאלת המשך – היא מופיעה בסוף הדיון. ענה עליה ישירות ובאופן מעשי, בהתבסס על מה שנאמר בדיון.";
export function followUpPrompt(p: Persona, intensity: Intensity): string {
  return systemPrompt(p, intensity, 4, FOLLOW_UP_TASK);
}

/** First sentence of a reply as plain text (no headings, tables or markdown), shortened to `max` chars. */
export function firstSentence(md: string, max = 160): string {
  const plain = md.split("\n").filter((l) => !/^\s*(\||#)/.test(l)).join(" ")
    .replace(/[*_`>]/g, "").replace(/^\s*\d+\.\s*/gm, "").replace(/\s+/g, " ").trim();
  const m = plain.match(/^.*?[.!?…](?=\s|$)/);
  const s = (m ? m[0] : plain).trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

/** The bottom line of a verdict ("## השורה התחתונה" section), or its first sentence. */
export function verdictBottomLine(md: string): string {
  const m = md.match(/##\s*השורה התחתונה\s*\n+([\s\S]*?)(\n##|$)/);
  return firstSentence(m ? m[1]! : md);
}

export interface PositionRow { persona: PersonaId; opening: string; latest: string | null }
/** Positions compared straight from the debate text (no model call): opening line vs. the latest thing each persona said. */
export function positionsTable(lines: DebateLine[]): PositionRow[] {
  return PERSONAS.map((p) => {
    const own = lines.filter((l) => l.persona === p.id);
    const first = own[0];
    if (!first) return null;
    const last = own[own.length - 1]!;
    const latestText = p.id === "strategist" && last.round === 3 ? verdictBottomLine(last.text) : firstSentence(last.text);
    const opening = firstSentence(first.text);
    return { persona: p.id, opening, latest: last === first || latestText === opening ? null : latestText };
  }).filter((r): r is PositionRow => r !== null);
}
