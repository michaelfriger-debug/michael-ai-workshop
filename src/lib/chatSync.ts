// Keeps regular chats in sync between devices (computer <-> phone).
// localStorage stays the working copy; the server (/api/sync/*) holds one shared copy.
// Rule: per chat, the newest `updatedAt` wins. Deletions travel as "tombstones".
import { applyRemoteChats, getLocalChat, getLocalChats, getTombstones, subscribeChats, type LegacyChat } from "./chatStore";
import { getSyncPrompts, isMockMode, putSyncPrompts, syncPull, syncPushChat } from "./api";
import { applyRemotePrompts, getPrompts, getPromptsMeta, markPromptsSynced, subscribePrompts } from "./promptStore";

const LAST_KEY = "michael-ai-last-sync";
let running = false;
let again = false;
let applying = false;
let applyingPrompts = false;
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export function getLastSync(): number {
  try { return Number(localStorage.getItem(LAST_KEY)) || 0; } catch { return 0; }
}

function schedule(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { void syncNow().catch(() => { /* offline: try again on the next trigger */ }); }, ms);
}

/** Syncs the prompt templates ("/" commands): the newest version wins. */
async function syncPrompts() {
  const { updatedAt, syncedAt } = getPromptsMeta();
  if (updatedAt > syncedAt) {
    // changed on this device since the last agreement: send it
    const mine = getPrompts().map((p) => ({ id: p.id, name: p.name, text: p.text }));
    const win = await putSyncPrompts({ updatedAt, prompts: mine });
    if (win.prompts && win.updatedAt > updatedAt) {
      applyingPrompts = true;
      try { applyRemotePrompts(win.prompts, win.updatedAt); } finally { applyingPrompts = false; }
    } else {
      markPromptsSynced(updatedAt);
    }
    return;
  }
  const remote = await getSyncPrompts();
  if (remote.prompts && remote.updatedAt > updatedAt) {
    applyingPrompts = true;
    try { applyRemotePrompts(remote.prompts, remote.updatedAt); } finally { applyingPrompts = false; }
  }
}

/** One sync round. Returns how many chats arrived and how many were sent. */
export async function syncNow(): Promise<{ pulled: number; pushed: number }> {
  if (typeof window === "undefined" || isMockMode()) return { pulled: 0, pushed: 0 };
  if (running) { again = true; return { pulled: 0, pushed: 0 }; }
  running = true;
  try {
    const known: Record<string, number> = {};
    getLocalChats().filter((c) => c.messages.length > 0).forEach((c) => { known[c.id] = c.updatedAt ?? c.createdAt; });
    const res = await syncPull(known, getTombstones());
    applying = true;
    try { applyRemoteChats(res.chats as LegacyChat[], res.deleted || {}); } finally { applying = false; }
    let pushed = 0;
    for (const id of res.need || []) {
      const c = getLocalChat(id);
      if (c && c.messages.length > 0) { await syncPushChat({ ...c, updatedAt: c.updatedAt ?? c.createdAt }); pushed++; }
    }
    try { await syncPrompts(); } catch { /* templates will sync on the next round */ }
    try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ignore */ }
    return { pulled: (res.chats || []).length, pushed };
  } finally {
    running = false;
    if (again) { again = false; schedule(1500); }
  }
}

/** Starts automatic syncing: on open, on return to the app, after every change, and once a minute. */
export function startChatSync(): () => void {
  if (started || typeof window === "undefined" || isMockMode()) return () => {};
  started = true;
  const unsubChats = subscribeChats(() => { if (!applying) schedule(3000); });
  const unsubPrompts = subscribePrompts(() => { if (!applyingPrompts) schedule(3000); });
  const unsub = () => { unsubChats(); unsubPrompts(); };
  const soon = () => schedule(300);
  const onVisible = () => { if (document.visibilityState === "visible") soon(); };
  window.addEventListener("focus", soon);
  window.addEventListener("online", soon);
  document.addEventListener("visibilitychange", onVisible);
  const iv = setInterval(() => { if (document.visibilityState === "visible") schedule(100); }, 60_000);
  schedule(500);
  return () => {
    started = false;
    unsub();
    clearInterval(iv);
    if (timer) clearTimeout(timer);
    window.removeEventListener("focus", soon);
    window.removeEventListener("online", soon);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
