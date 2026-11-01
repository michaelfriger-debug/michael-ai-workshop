// Regular (non-workspace) chat history — same key and structure as legacy/public/index.html:
//   const STORAGE_KEY = "michael-ai-chats-v2";
//   chat = { id, title, messages, createdAt }
//   message = { role, content, attachments?, createdAt?, model? }
// Selected model — legacy key "michael-ai-model".
import { useSyncExternalStore } from "react";

export const CHATS_KEY = "michael-ai-chats-v2";
export const MODEL_KEY = "michael-ai-model";

export interface LegacyAttachment { id: string; name?: string; size?: number; type?: string; [k: string]: unknown }
export interface LegacyMessage {
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: LegacyAttachment[];
  createdAt?: number;
  model?: string;
  /** OpenRouter cost of this answer in USD (assistant messages only). */
  cost?: number;
  tokensIn?: number;
  tokensOut?: number;
  /** Generated image URLs (served by the server under /api/images/file/...). */
  images?: string[];
}
export interface LegacyChat { id: string; title: string; messages: LegacyMessage[]; createdAt: number; /** Locked chats can't be deleted (by mistake). */ locked?: boolean }

const listeners = new Set<() => void>();
let cache: LegacyChat[] | null = null;
const EMPTY: LegacyChat[] = [];

function read(): LegacyChat[] {
  if (typeof window === "undefined") return EMPTY;
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(CHATS_KEY) || "[]");
    cache = Array.isArray(v) ? v : [];
  } catch {
    cache = [];
  }
  return cache;
}
function write(chats: LegacyChat[]) {
  cache = chats;
  localStorage.setItem(CHATS_KEY, JSON.stringify(chats));
  listeners.forEach((l) => l());
}

export const getLocalChats = read;
export const getLocalChat = (id: string) => read().find((c) => c.id === id);

/** legacy uid() */
export function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/** legacy createNewChat(): new chat goes first. */
export function createLocalChat(): LegacyChat {
  const chat: LegacyChat = { id: uid(), title: "שיחה חדשה", messages: [], createdAt: Date.now() };
  write([chat, ...read()]);
  return chat;
}

/** legacy autoTitle() */
export function autoTitle(current: string, text: string) {
  if (current !== "שיחה חדשה") return current;
  // strip markdown symbols (###, **, >, -) so titles stay clean
  let title = text.replace(/[#*_`>]+/g, " ").replace(/^\s*[-•]\s+/, "").replace(/\s+/g, " ").trim();
  if (title.length > 34) title = title.slice(0, 34) + "...";
  return title || "שיחה חדשה";
}

export function saveLocalChat(chat: LegacyChat) {
  const list = read();
  write(list.some((c) => c.id === chat.id) ? list.map((c) => (c.id === chat.id ? chat : c)) : [chat, ...list]);
}

/** Rename a chat (same structure, only `title` changes). */
export function renameLocalChat(id: string, title: string) {
  const t = title.replace(/\s+/g, " ").trim();
  if (!t) return;
  write(read().map((c) => (c.id === id ? { ...c, title: t } : c)));
}

/** Move a chat within the list (order in the array = order in the sidebar). */
export function moveLocalChat(id: string, to: "up" | "down" | "top" | "bottom") {
  const list = [...read()];
  const i = list.findIndex((c) => c.id === id);
  if (i < 0) return;
  const [chat] = list.splice(i, 1);
  if (!chat) return;
  const j = to === "top" ? 0 : to === "bottom" ? list.length : to === "up" ? Math.max(0, i - 1) : Math.min(list.length, i + 1);
  list.splice(j, 0, chat);
  write(list);
}

/** Lock / unlock a chat. Returns the new locked state. */
export function toggleLockLocalChat(id: string): boolean {
  let next = false;
  write(read().map((c) => {
    if (c.id !== id) return c;
    next = !c.locked;
    return { ...c, locked: next };
  }));
  return next;
}

/** Delete one chat. Locked chats are refused (returns false). */
export function deleteLocalChat(id: string): boolean {
  const chat = read().find((c) => c.id === id);
  if (chat?.locked) return false;
  write(read().filter((c) => c.id !== id));
  return true;
}

/** Delete every regular chat except locked ones. Returns how many were deleted. */
export function deleteAllLocalChats(): number {
  const before = read();
  const kept = before.filter((c) => c.locked);
  write(kept);
  return before.length - kept.length;
}

export function useLocalChats(): LegacyChat[] {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    read,
    () => EMPTY,
  );
}

export function getStoredModel(): string {
  if (typeof window === "undefined") return "hermes-agent";
  return localStorage.getItem(MODEL_KEY) || "hermes-agent";
}
export function setStoredModel(id: string) {
  if (typeof window !== "undefined" && id) localStorage.setItem(MODEL_KEY, id);
}
