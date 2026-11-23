import { useSyncExternalStore } from "react";

/** Hermes personal lists (tasks, shopping, any topic) — stored in this browser only. */
export type ListItem = { id: string; text: string; done: boolean };
export type HermesList = { id: string; name: string; items: ListItem[] };

const KEY = "michael-ai-hermes-lists";
const DEFAULT: HermesList[] = [{ id: "tasks", name: "משימות", items: [] }];
const subs = new Set<() => void>();
let cache: HermesList[] | null = null;

const uid = () => Math.random().toString(36).slice(2, 10);

export function getLists(): HermesList[] {
  if (cache) return cache;
  try { const raw = localStorage.getItem(KEY); cache = raw ? (JSON.parse(raw) as HermesList[]) : DEFAULT; }
  catch { cache = DEFAULT; }
  return cache;
}
function save(next: HermesList[]) {
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
export function useHermesLists() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, getLists, () => DEFAULT);
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ");
const findList = (name: string) => getLists().find((l) => l.name === norm(name));

/** Adds items to a list by name; creates the list when it doesn't exist. Returns whether it was created. */
export function addItems(listName: string, texts: string[]): boolean {
  const name = norm(listName);
  const lists = getLists();
  const existing = lists.find((l) => l.name === name);
  const items = texts.map((t) => ({ id: uid(), text: norm(t), done: false })).filter((i) => i.text);
  if (existing) { save(lists.map((l) => (l === existing ? { ...l, items: [...l.items, ...items] } : l))); return false; }
  save([...lists, { id: uid(), name, items }]);
  return true;
}
export function createList(name: string) { if (!findList(name)) save([...getLists(), { id: uid(), name: norm(name), items: [] }]); }
export function deleteList(id: string) { save(getLists().filter((l) => l.id !== id)); }
export function toggleItem(listId: string, itemId: string) {
  save(getLists().map((l) => (l.id !== listId ? l : { ...l, items: l.items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)) })));
}
export function removeItem(listId: string, itemId: string) {
  save(getLists().map((l) => (l.id !== listId ? l : { ...l, items: l.items.filter((i) => i.id !== itemId) })));
}
export function addItemTo(listId: string, text: string) {
  const l = getLists().find((x) => x.id === listId);
  if (l) addItems(l.name, [text]);
}

export type ListCommand =
  | { kind: "add"; list: string; items: string[] }
  | { kind: "delete"; list: string }
  | { kind: "none" };

const splitItems = (s: string) => s.split(/,|،|\s+ו(?=\S)|\n/).map((x) => x.trim()).filter(Boolean);
const clean = (s: string) => s.replace(/^(ה)?(רשימת|רשימה)\s+/, "").replace(/[.!?]+$/, "").trim();

/** Understands simple Hebrew list commands sent to Hermes. */
export function parseListCommand(input: string): ListCommand {
  const t = input.trim().replace(/^(הרמס[,،]?\s*)/, "");
  let m = t.match(/^(?:תמחק|מחק|תסגור|סגור)\s+(?:את\s+)?(?:ה)?רשימת\s+(.+)$/) ?? t.match(/^סיימנו\s+עם\s+(?:ה)?(?:רשימת\s+)?(.+?)(?:[,،]?\s*(?:תמחק|מחק).*)?$/);
  if (m?.[1]) return { kind: "delete", list: clean(m[1]) };
  m = t.match(/^(?:תוסיף|הוסף|תרשום|רשום|תכניס)\s+(?:ל|ב)(?:ה)?רשימ(?:ת|ה של)\s+([^:]+?)\s*:\s*(.+)$/s);
  if (m?.[1] && m[2]) return { kind: "add", list: clean(m[1]), items: splitItems(m[2]) };
  m = t.match(/^(?:תוסיף|הוסף|תרשום|רשום|תכניס)\s+(.+?)\s+(?:ל|ב)(?:ה)?רשימ(?:ת|ה של)\s+(.+)$/s);
  if (m?.[1] && m[2]) return { kind: "add", list: clean(m[2]), items: splitItems(m[1]) };
  m = t.match(/^(?:תוסיף|הוסף|תרשום|רשום)?\s*משימה(?:\s+חדשה)?\s*:?\s+(.+)$/s);
  if (m?.[1]) return { kind: "add", list: "משימות", items: [m[1].replace(/[.!]+$/, "")] };
  return { kind: "none" };
}

/** Runs a parsed command and returns Hermes's confirmation, or null when nothing matched. */
export function applyListCommand(cmd: ListCommand): string | null {
  if (cmd.kind === "add") {
    const created = addItems(cmd.list, cmd.items);
    return `${created ? `🆕 פתחתי רשימה חדשה: **${norm(cmd.list)}**\n\n` : ""}✅ הוספתי ל־**${norm(cmd.list)}**:\n${cmd.items.map((i) => `- ${i}`).join("\n")}`;
  }
  if (cmd.kind === "delete") {
    const l = findList(cmd.list);
    if (!l) return `לא מצאתי רשימה בשם **${cmd.list}**.`;
    deleteList(l.id);
    return `🗑️ מחקתי את הרשימה **${l.name}**.`;
  }
  return null;
}
