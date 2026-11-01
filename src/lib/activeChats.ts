// Which chats are "working" right now (waiting for / receiving an answer). Used for the blue dot in the sidebar.
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let active: ReadonlySet<string> = new Set();
const EMPTY: ReadonlySet<string> = new Set();

export function setChatActive(id: string, on: boolean) {
  if (active.has(id) === on) return;
  const next = new Set(active);
  if (on) next.add(id); else next.delete(id);
  active = next;
  listeners.forEach((l) => l());
}

export function useActiveChats(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => active,
    () => EMPTY,
  );
}
