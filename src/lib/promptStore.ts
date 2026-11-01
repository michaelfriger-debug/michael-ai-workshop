// Prompt templates ("/" commands). Stored in the browser (localStorage), same pattern as chatStore.
import { useSyncExternalStore } from "react";

export const PROMPTS_KEY = "michael-ai-prompts-v1";

export interface PromptTemplate { id: string; name: string; text: string }

export const DEFAULT_PROMPTS: PromptTemplate[] = [
  { id: "d-summarize", name: "סכם", text: "סכם את הטקסט הבא בקצרה, בנקודות ברורות:\n\n" },
  { id: "d-translate", name: "תרגם", text: "תרגם את הטקסט הבא לעברית (ואם הוא כבר בעברית, תרגם לאנגלית). שמור על הטון והמשמעות:\n\n" },
  { id: "d-improve", name: "שפר", text: "שפר את הניסוח של הטקסט הבא. שמור על המשמעות, ותן גרסה אחת מוכנה לשליחה:\n\n" },
  { id: "d-fix", name: "תקן", text: "תקן שגיאות כתיב ודקדוק בטקסט הבא, בלי לשנות את הסגנון. החזר רק את הטקסט המתוקן:\n\n" },
  { id: "d-explain", name: "הסבר", text: "הסבר לי בפשטות, כאילו אני מתחיל, ועם דוגמה אחת:\n\n" },
  { id: "d-code", name: "קוד", text: "עבור על הקוד הבא, מצא באגים ובעיות, והצע גרסה משופרת:\n\n" },
  { id: "d-mail", name: "מייל", text: "כתוב מייל מקצועי וקצר בעברית לפי הפרטים הבאים:\n\n" },
];

const listeners = new Set<() => void>();
let cache: PromptTemplate[] | null = null;
const EMPTY: PromptTemplate[] = [];

function read(): PromptTemplate[] {
  if (typeof window === "undefined") return EMPTY;
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(PROMPTS_KEY);
    const v = raw === null ? null : JSON.parse(raw);
    cache = Array.isArray(v) ? v : DEFAULT_PROMPTS;
  } catch {
    cache = DEFAULT_PROMPTS;
  }
  return cache;
}
function write(list: PromptTemplate[]) {
  cache = list;
  try { localStorage.setItem(PROMPTS_KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ }
  listeners.forEach((l) => l());
}

/** Command names have no spaces and no leading "/". */
export const cleanName = (n: string) => n.replace(/^\/+/, "").replace(/\s+/g, "-").trim();

export function savePrompt(input: { id?: string; name: string; text: string }): boolean {
  const name = cleanName(input.name);
  if (!name || !input.text.trim()) return false;
  const list = read();
  if (input.id && list.some((p) => p.id === input.id)) {
    write(list.map((p) => (p.id === input.id ? { ...p, name, text: input.text } : p)));
  } else {
    write([...list, { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), name, text: input.text }]);
  }
  return true;
}
export function deletePrompt(id: string) {
  write(read().filter((p) => p.id !== id));
}
/** Adds back any default template that is missing (by id). Returns how many were added. */
export function restoreDefaultPrompts(): number {
  const list = read();
  const missing = DEFAULT_PROMPTS.filter((d) => !list.some((p) => p.id === d.id));
  if (missing.length) write([...list, ...missing]);
  return missing.length;
}

export function usePrompts(): PromptTemplate[] {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    read,
    () => EMPTY,
  );
}
