import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* ---------- Route ---------- */
export const Route = createFileRoute("/tasks/snooze")({
  validateSearch: (s: Record<string, unknown>) => ({
    ids: typeof s["ids"] === "string" ? s["ids"] : "",
  }),
  component: TasksSnoozePage,
});

/* ---------- Types ---------- */
type Task = { id: string; task: string; due: string; priority: string };
type ItemState = { status: "open" | "busy" | "done" | "snoozed" | "gone"; message?: string };

/* ---------- Time helpers (wall clock in Asia/Jerusalem) ---------- */
const TZ = "Asia/Jerusalem";

/** Current Jerusalem wall-clock time, stored in the UTC fields of a Date. */
export function jerusalemNow(): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD HH:MM" from a wall-clock Date (UTC fields). */
export function formatDue(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function atTime(base: Date, addDays: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + addDays, hour, minute));
}

export type SnoozeOption = { key: string; label: string; due: string };

/** Quick snooze choices, computed from the current Jerusalem time. */
export function snoozeOptions(now: Date = jerusalemNow()): SnoozeOption[] {
  const opts: SnoozeOption[] = [
    { key: "hour", label: "עוד שעה", due: formatDue(new Date(now.getTime() + 60 * 60 * 1000)) },
  ];
  const minutesNow = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (minutesNow < 19 * 60 + 30) opts.push({ key: "evening", label: "הערב ב-20:00", due: formatDue(atTime(now, 0, 20)) });
  opts.push({ key: "tomorrow", label: "מחר ב-9:00", due: formatDue(atTime(now, 1, 9)) });
  opts.push({ key: "week", label: "עוד שבוע", due: formatDue(atTime(now, 7, 9)) });
  return opts;
}

/* ---------- API hook ---------- */
export function useTaskActions() {
  const act = useCallback(async (id: string, action: "done" | "snooze", due?: string) => {
    try {
      const r = await fetch("/api/tasks/action", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "snooze" ? { id, action, due } : { id, action }),
      });
      let data: { ok?: boolean; message?: string; error?: string } = {};
      try { data = await r.json(); } catch { /* not JSON */ }
      return { ok: r.status === 200 && data.ok !== false, message: data.message || data.error || `שגיאה (${r.status})` };
    } catch {
      return { ok: false, message: "אין חיבור לשרת. נסה שוב." };
    }
  }, []);
  return { act };
}

/* ---------- Snooze chips (reusable) ---------- */
export function SnoozeChips(props: { disabled?: boolean; onPick: (due: string) => void }) {
  const options = useMemo(() => snoozeOptions(), []);
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState(() => formatDue(atTime(jerusalemNow(), 1, 9)).replace(" ", "T"));
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          disabled={props.disabled}
          onClick={() => props.onPick(o.due)}
          className="rounded-full border border-border bg-muted px-3 py-2 text-sm text-foreground active:scale-95 disabled:opacity-50"
        >
          {o.label}
        </button>
      ))}
      {!custom ? (
        <button
          type="button"
          disabled={props.disabled}
          onClick={() => setCustom(true)}
          className="rounded-full border border-border px-3 py-2 text-sm text-foreground active:scale-95 disabled:opacity-50"
        >
          בחר שעה
        </button>
      ) : (
        <div className="flex w-full items-center gap-2">
          <input
            type="datetime-local"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            dir="ltr"
          />
          <button
            type="button"
            disabled={props.disabled || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)}
            onClick={() => props.onPick(value.replace("T", " "))}
            className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
          >
            שמור
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Notifications ---------- */
/** Which open task notifications are fully handled (every task id in them is done or snoozed). */
export function handledNotifications<T extends { data?: unknown }>(list: T[], handled: Set<string>): T[] {
  return list.filter((n) => {
    const ids = (n.data as { taskIds?: unknown } | undefined)?.taskIds;
    return Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === "string" && handled.has(id));
  });
}

/** Close the phone notifications whose tasks were all handled on this screen (best effort). */
async function closeHandledNotifications(handled: Set<string>) {
  try {
    if (!handled.size || typeof navigator === "undefined" || !navigator.serviceWorker) return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    for (const n of handledNotifications(await reg.getNotifications(), handled)) n.close();
  } catch { /* notifications API not available: nothing to close */ }
}

/* ---------- Page ---------- */
function TasksSnoozePage() {
  const { ids } = Route.useSearch();
  const navigate = useNavigate();
  const { act } = useTaskActions();
  const wanted = useMemo(() => ids.split(",").map((x) => x.trim()).filter((x) => /^t\d{1,6}$/.test(x)), [ids]);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [state, setState] = useState<Record<string, ItemState>>({});
  const [loadError, setLoadError] = useState("");
  const [snoozing, setSnoozing] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const q = wanted.length ? `?ids=${encodeURIComponent(wanted.join(","))}` : "";
    fetch(`/api/tasks/open${q}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { tasks?: Task[] }) => {
        if (!alive) return;
        const list = d.tasks ?? [];
        setTasks(list);
        const init: Record<string, ItemState> = {};
        for (const id of wanted) if (!list.some((t) => t.id === id)) init[id] = { status: "gone", message: "כבר טופל" };
        setState(init);
      })
      .catch(() => alive && setLoadError("לא הצלחתי לטעון את המשימות. בדוק חיבור ונסה שוב."));
    return () => { alive = false; };
  }, [wanted]);

  const finish = useCallback(() => {
    if (typeof window !== "undefined" && window.history.length > 1) window.history.back();
    else navigate({ to: "/" });
  }, [navigate]);

  // One request per task at a time: a second tap (even within the same frame) is ignored, and a handled task is never sent again.
  const inFlight = useRef(new Set<string>());
  const finished = useRef(new Set<string>());
  const run = async (id: string, action: "done" | "snooze", due?: string) => {
    if (inFlight.current.has(id) || finished.current.has(id)) return;
    inFlight.current.add(id);
    setState((s) => ({ ...s, [id]: { status: "busy" } }));
    const r = await act(id, action, due);
    inFlight.current.delete(id);
    if (r.ok) finished.current.add(id);
    setState((s) => ({ ...s, [id]: r.ok ? { status: action === "done" ? "done" : "snoozed", message: action === "done" ? "סומן כבוצע" : `נדחה ל-${due}` } : { status: "open", message: r.message } }));
    if (r.ok) setSnoozing(null);
  };

  // A notification disappears from the phone once every task in it was handled here (done, snoozed or already gone).
  useEffect(() => {
    const handled = new Set(Object.entries(state).filter(([, v]) => ["done", "snoozed", "gone"].includes(v.status)).map(([k]) => k));
    void closeHandledNotifications(handled);
  }, [state]);

  // When every task on the screen is handled, close the screen after a short pause.
  useEffect(() => {
    if (!tasks || !tasks.length) return;
    const allHandled = tasks.every((t) => ["done", "snoozed"].includes(state[t.id]?.status ?? "open"));
    if (!allHandled) return;
    const timer = setTimeout(finish, 1200);
    return () => clearTimeout(timer);
  }, [tasks, state, finish]);

  return (
    <div dir="rtl" className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 bg-background p-4 text-foreground">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{wanted.length ? "המשימות מההתראה" : "המשימות הפתוחות"}</h1>
        <button type="button" onClick={finish} className="text-sm text-muted-foreground">סגור</button>
      </div>

      {loadError && <p className="rounded-lg bg-muted p-3 text-sm">{loadError}</p>}
      {!tasks && !loadError && <p className="text-sm text-muted-foreground">טוען…</p>}

      {tasks && tasks.length === 0 && wanted.length === 0 && (
        <p className="text-sm text-muted-foreground">אין משימות פתוחות.</p>
      )}

      {wanted
        .filter((id) => state[id]?.status === "gone")
        .map((id) => (
          <div key={id} className="rounded-xl border border-border p-3 text-sm text-muted-foreground">
            [{id}] כבר טופל
          </div>
        ))}

      {tasks?.map((t) => {
        const st = state[t.id] ?? { status: "open" as const };
        const handled = st.status === "done" || st.status === "snoozed";
        return (
          <div key={t.id} className={`flex flex-col gap-3 rounded-xl border border-border p-4 ${handled ? "opacity-60" : ""}`}>
            <div>
              <p className="font-medium leading-snug">{t.task}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t.due ? `יעד: ${t.due}` : "ללא יעד"}
                {t.priority && t.priority !== "רגילה" ? ` · עדיפות ${t.priority}` : ""}
              </p>
            </div>

            {!handled && (
              <>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={st.status === "busy"}
                    onClick={() => run(t.id, "done")}
                    className="min-h-11 flex-1 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                  >
                    ✅ בוצע
                  </button>
                  <button
                    type="button"
                    disabled={st.status === "busy"}
                    aria-expanded={snoozing === t.id}
                    onClick={() => setSnoozing((cur) => (cur === t.id ? null : t.id))}
                    className="min-h-11 flex-1 rounded-lg border border-border px-4 py-2 text-sm font-medium disabled:opacity-50"
                  >
                    ⏰ דחה
                  </button>
                </div>
                {snoozing === t.id && <SnoozeChips disabled={st.status === "busy"} onPick={(due) => run(t.id, "snooze", due)} />}
              </>
            )}

            {st.message && (
              <p className={`text-xs ${st.status === "open" ? "text-destructive" : "text-muted-foreground"}`}>{st.message}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
