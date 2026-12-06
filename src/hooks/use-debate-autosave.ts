import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, ConsultError, savedAvailable, savedCreate, savedSave, type SavedLine } from "@/lib/api";

// Autosave of one consultation-room debate to the server (saved debates). One save at a time; the latest state wins.
//  - completed replies only: the reply being written is never saved, so a refresh never stores half an answer
//  - a version number from the server: a stale or parallel save is refused there (409) and never overwrites newer data
//  - no network: the state is kept in sessionStorage (survives a refresh) and retried with backoff and on "online"
//  - leaving the page: a last save with keepalive when it is small enough; otherwise the sessionStorage copy is used
export type SaveState = "off" | "saving" | "saved" | "pending" | "offline" | "conflict" | "error";
export interface Snapshot { lines: SavedLine[]; step: number; status: "running" | "stopped" | "done"; budgetId?: string | undefined }
const PENDING_KEY = (id: string) => `michael-ai-consult-pending:${id}`;
const BACKOFF = [2000, 5000, 15000, 30000];
const KEEPALIVE_MAX = 60000;

function readPending(id: string): { version: number; snap: Snapshot } | null {
  try { const s = sessionStorage.getItem(PENDING_KEY(id)); return s ? (JSON.parse(s) as { version: number; snap: Snapshot }) : null; } catch { return null; }
}
function writePending(id: string, version: number, snap: Snapshot) { try { sessionStorage.setItem(PENDING_KEY(id), JSON.stringify({ version, snap })); } catch { /* storage full or blocked */ } }
function clearPending(id: string) { try { sessionStorage.removeItem(PENDING_KEY(id)); } catch { /* ignore */ } }
const newKey = () => (globalThis.crypto && "randomUUID" in globalThis.crypto ? globalThis.crypto.randomUUID().replace(/-/g, "") : `k${Date.now()}${Math.random().toString(36).slice(2)}`);

export function useDebateAutosave() {
  const [state, setState] = useState<SaveState>("off");
  const [savedId, setSavedId] = useState<string | null>(null);
  const idRef = useRef<string | null>(null);
  const versionRef = useRef(0);
  const pendingRef = useRef<Snapshot | null>(null);
  const shrinkRef = useRef(false);
  const busyRef = useRef(false);
  const createRef = useRef<Promise<string | null> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triesRef = useRef(0);
  const stoppedRef = useRef(false);
  const flushRef = useRef<() => Promise<void>>(async () => {});

  const clearTimer = () => { if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; } };
  const later = (ms: number) => { clearTimer(); timerRef.current = setTimeout(() => { void flushRef.current(); }, ms); };

  const flush = useCallback(async () => {
    const id = idRef.current;
    if (!id || busyRef.current || stoppedRef.current || !pendingRef.current) return;
    busyRef.current = true;
    const snap = pendingRef.current, shrink = shrinkRef.current;
    setState("saving");
    try {
      const r = await savedSave(id, { version: versionRef.current, ...snap, ...(shrink ? { allowShrink: true } : {}) });
      versionRef.current = r.version; triesRef.current = 0;
      if (pendingRef.current === snap) { pendingRef.current = null; shrinkRef.current = false; clearPending(id); setState("saved"); }
      else { writePending(id, versionRef.current, pendingRef.current!); later(0); }
    } catch (e) {
      if (e instanceof ConsultError && e.status === 409) {
        // newer data elsewhere (another tab or device): never overwrite it silently
        stoppedRef.current = true; setState("conflict");
      } else if (e instanceof ConsultError && e.status && e.status < 500 && e.status !== 408 && e.status !== 429) {
        stoppedRef.current = true; setState("error");
      } else {
        writePending(id, versionRef.current, pendingRef.current ?? snap);
        setState(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "pending");
        later(BACKOFF[Math.min(triesRef.current++, BACKOFF.length - 1)]!);
      }
    } finally { busyRef.current = false; }
  }, []);
  flushRef.current = flush;

  /** Start saving a new debate (returns the saved id, or null when saving is not available). Never blocks the debate. */
  const begin = useCallback(async (b: { dilemma: string; intensity: "calm" | "heated"; budgetId?: string | undefined }): Promise<string | null> => {
    if (!savedAvailable()) { setState("off"); return null; }
    stoppedRef.current = false; idRef.current = null; setSavedId(null); pendingRef.current = null; versionRef.current = 0;
    setState("pending"); // from now on every completed reply is queued, even before the server record exists
    const clientKey = newKey();
    const attempt = async (n: number): Promise<string | null> => {
      try {
        const d = await savedCreate({ clientKey, dilemma: b.dilemma, intensity: b.intensity, budgetId: b.budgetId });
        // a server without the saving feature yet (older version): stay silent, the debate runs as before
        if (!d || typeof d.id !== "string" || typeof d.version !== "number") { pendingRef.current = null; setState("off"); return null; }
        idRef.current = d.id; versionRef.current = d.version; setSavedId(d.id); setState(pendingRef.current ? "pending" : "saved");
        if (pendingRef.current) void flushRef.current();
        return d.id;
      } catch (e) {
        if (e instanceof ConsultError && e.status === 404) { pendingRef.current = null; setState("off"); return null; }
        if (e instanceof ConsultError && e.status && e.status < 500 && e.status !== 408 && e.status !== 429) { setState("error"); return null; }
        if (n >= 3) { setState("error"); return null; }
        setState("pending"); await new Promise((r) => setTimeout(r, BACKOFF[n]));
        return attempt(n + 1); // same client key: the server returns the same record if the first try did arrive
      }
    };
    createRef.current = attempt(0);
    return createRef.current;
  }, []);

  /** Attach to a debate loaded from the server (version = the loaded version). Re-pushes a newer copy left by a refresh. */
  const attach = useCallback((id: string, version: number, linesOnServer: number) => {
    stoppedRef.current = false; idRef.current = id; versionRef.current = version; setSavedId(id); setState("saved");
    const p = readPending(id);
    if (p && p.version === version && p.snap.lines.length > linesOnServer) { pendingRef.current = p.snap; setState("pending"); void flushRef.current(); return p.snap; }
    if (p) clearPending(id);
    return null;
  }, []);

  /** Queue the latest completed state; saved shortly after (one request at a time). */
  const schedule = useCallback((snap: Snapshot, opts?: { allowShrink?: boolean }) => {
    if (stoppedRef.current || (!idRef.current && !createRef.current)) return;
    pendingRef.current = snap; if (opts?.allowShrink) shrinkRef.current = true;
    if (idRef.current) { writePending(idRef.current, versionRef.current, snap); setState((s) => (s === "saving" ? s : "pending")); later(500); }
  }, []);

  const reset = useCallback(() => {
    clearTimer(); idRef.current = null; createRef.current = null; pendingRef.current = null; versionRef.current = 0; stoppedRef.current = false;
    setSavedId(null); setState("off");
  }, []);
  const retry = useCallback(() => { triesRef.current = 0; void flushRef.current(); }, []);

  useEffect(() => {
    const online = () => { triesRef.current = 0; void flushRef.current(); };
    const leave = () => {
      const id = idRef.current, snap = pendingRef.current;
      if (!id || !snap || stoppedRef.current) return;
      writePending(id, versionRef.current, snap);
      const body = JSON.stringify({ version: versionRef.current, ...snap });
      if (body.length < KEEPALIVE_MAX && !busyRef.current) void savedSave(id, { version: versionRef.current, ...snap }, true).catch(() => {});
    };
    window.addEventListener("online", online);
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("online", online); window.removeEventListener("pagehide", leave); clearTimer(); };
  }, []);

  return { state, savedId, begin, attach, schedule, reset, retry, isApiError: (e: unknown) => e instanceof ApiError };
}
