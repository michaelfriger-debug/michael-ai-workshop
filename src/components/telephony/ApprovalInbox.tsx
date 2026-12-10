import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { BellRing, ShieldQuestion } from "lucide-react";
import { Btn, Card } from "@/components/app/ui";
import { ApiError, getTelPending, isMockMode, telApprovalDecide, telVerifyDecide, telVerifyTest, type TelApproval, type TelPending, type TelVerification } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Seconds left right now: the server's secondsLeft at fetch time minus the time since that fetch. Never negative. */
export const leftNow = (secondsLeft: number, fetchedAt: number, now: number) => Math.max(0, Math.ceil(secondsLeft - Math.max(0, now - fetchedAt) / 1000));
const UUIDISH = /^[A-Za-z0-9-]{8,64}$/;
const readFocus = (): string => {
  try { const q = new URLSearchParams(window.location.search); const v = q.get("verify") || q.get("approval") || ""; return UUIDISH.test(v) ? v : ""; } catch { return ""; }
};
type Done = { text: string; ok: boolean };
const POLL_MS = 3000, OFF_POLL_MS = 30000, DONE_KEEP_MS = 60000;

/**
 * Owner inbox for Maya's requests: "is this really you?" (verification) and "approve exactly this action" (approval).
 * Auth is the site's existing protection (same calls as the rest of /telephony). Nothing here is ever approved automatically,
 * a decision is one tap on one item, and an expired request or one whose call ended cannot be approved. The server lists only
 * pending items, so a decided item is shown from the server's answer for a minute; real execution is not available yet.
 */
export function ApprovalInbox() {
  const [data, setData] = useState<TelPending | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, Done & { at: number }>>({});
  const [tick, setTick] = useState(() => Date.now());
  const [focus] = useState(readFocus);
  const mock = isMockMode();
  const inflight = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current) return; inflight.current = true;
    try { const d = await getTelPending(); setData(d); setFetchedAt(Date.now()); setOff(false); }
    catch (e) { if (e instanceof ApiError && e.status === 503) setOff(true); /* other errors: keep the last list; the next poll retries */ }
    finally { inflight.current = false; }
  }, []);

  useEffect(() => {
    void load();
    const poll = setInterval(() => { if (document.visibilityState === "visible") void load(); }, off ? OFF_POLL_MS : POLL_MS);
    const wake = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", wake); window.addEventListener("focus", wake);
    return () => { clearInterval(poll); document.removeEventListener("visibilitychange", wake); window.removeEventListener("focus", wake); };
  }, [load, off]);
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 1000); return () => clearInterval(t); }, []);

  const decide = async (kind: "verify" | "approval", id: string, action: "approve" | "decline") => {
    if (busy) return; setBusy(id);
    try {
      if (mock) { setData((d) => d && { ...d, verifications: d.verifications.filter((v) => v.id !== id), approvals: d.approvals.filter((a) => a.id !== id) }); }
      else if (kind === "verify") await telVerifyDecide(id, action); else await telApprovalDecide(id, action);
      setDone((m) => ({ ...m, [id]: { at: Date.now(), ok: true, text: action === "approve" ? (kind === "verify" ? "אומת. תקף לשיחה הזו בלבד." : "אושר. ביצוע בפועל: עדיין לא זמין.") : "נדחה." } }));
    } catch (e) {
      setDone((m) => ({ ...m, [id]: { at: Date.now(), ok: false, text: e instanceof ApiError ? e.message : "הפעולה נכשלה. נסה שוב." } }));
    } finally { setBusy(null); if (!mock) void load(); }
  };
  const testPush = async () => {
    try { const r = await telVerifyTest(); toast[r.notified ? "success" : "warning"](r.notified ? "נשלחה התראת בדיקה. בדוק שהגיעה גם כשהמסך נעול." : "ההתראה לא נשלחה. הבקשה מופיעה כאן ברשימה."); void load(); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : "בדיקת ההתראות נכשלה"); }
  };

  const keep = Object.entries(done).filter(([, d]) => tick - d.at < DONE_KEEP_MS);
  const vs: TelVerification[] = data?.verifications ?? [], as: TelApproval[] = data?.approvals ?? [];
  if (off && keep.length === 0) return null; // feature not enabled on the server: nothing to show
  const notifBlocked = typeof Notification !== "undefined" && Notification.permission !== "granted";
  const empty = vs.length === 0 && as.length === 0 && keep.length === 0;

  return (
    <Card title="אישורי מאיה" icon={<ShieldQuestion className="size-5" aria-hidden />} action={<Btn variant="ghost" onClick={() => void testPush()} aria-label="בדוק התראות"><BellRing className="size-4" aria-hidden />בדוק התראות</Btn>}>
      {notifBlocked && <p className="mb-3 rounded-lg bg-muted p-3 text-sm">ההתראות חסומות או לא אושרו בדפדפן, ולכן בקשות לא יגיעו כשהאפליקציה סגורה. אפשר לאשר התראות בהגדרות האתר. עד אז הבקשות מופיעות כאן כשהמסך פתוח.</p>}
      {empty && <p className="text-sm text-muted-foreground">אין בקשות ממתינות.</p>}
      <ul className="space-y-3">
        {vs.map((v) => { const left = leftNow(v.secondsLeft, fetchedAt, tick), d = done[v.id]; return (
          <li key={v.id} className={cn("rounded-xl border border-border p-3", focus === v.id && "ring-2 ring-ring")}>
            <p className="font-bold">מישהו מבקש לאמת אותך כבעלים בשיחה</p>
            <p className="text-sm">מספר מתקשר: <b dir="ltr">{v.from || "חסוי"}</b></p>
            <p className="text-sm text-muted-foreground">אישור תקף לשיחה הזו בלבד. {left > 0 ? `נותרו ${left} שניות.` : "פג תוקף."}</p>
            {d ? <p role="status" className={cn("mt-2 text-sm", !d.ok && "text-destructive")}>{d.text}</p> : (
              <div className="mt-2 flex flex-wrap gap-2">
                <Btn variant="primary" disabled={left === 0 || busy !== null} onClick={() => void decide("verify", v.id, "approve")}>זה אני, אשר</Btn>
                <Btn variant="danger" disabled={left === 0 || busy !== null} onClick={() => void decide("verify", v.id, "decline")}>זה לא אני, דחה</Btn>
              </div>)}
          </li>); })}
        {as.map((a) => { const left = leftNow(a.secondsLeft, fetchedAt, tick), d = done[a.id]; return (
          <li key={a.id} className={cn("rounded-xl border border-border p-3", focus === a.id && "ring-2 ring-ring")}>
            <p className="font-bold">מאיה מבקשת אישור: {a.label}</p>
            {a.summary && <p className="text-sm">{a.summary}</p>}
            <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-muted p-2 text-sm" aria-label="פרטי הפעולה המדויקים">
              {Object.entries(a.params).map(([k, val]) => (<div key={k} className="contents"><dt className="font-medium" dir="ltr">{k}</dt><dd className="break-words">{String(val)}</dd></div>))}
              {Object.keys(a.params).length === 0 && <dd className="col-span-2 text-muted-foreground">ללא פרמטרים</dd>}
            </dl>
            <p className="text-sm">מספר מתקשר: <b dir="ltr">{a.from || "חסוי"}</b> · קוד זיהוי: <b dir="ltr">{a.bind}</b></p>
            <p className="text-sm text-muted-foreground">האישור חד־פעמי ותקף לפעולה הזו בלבד. {left > 0 ? `נותרו ${left} שניות.` : "פג תוקף."}</p>
            {d ? <p role="status" className={cn("mt-2 text-sm", !d.ok && "text-destructive")}>{d.text}</p> : (
              <div className="mt-2 flex flex-wrap gap-2">
                <Btn variant="primary" disabled={left === 0 || busy !== null} onClick={() => void decide("approval", a.id, "approve")}>אשר פעולה זו בלבד</Btn>
                <Btn variant="danger" disabled={left === 0 || busy !== null} onClick={() => void decide("approval", a.id, "decline")}>דחה</Btn>
              </div>)}
          </li>); })}
        {keep.filter(([id]) => !vs.some((v) => v.id === id) && !as.some((a) => a.id === id)).map(([id, d]) => (
          <li key={id} role="status" className={cn("rounded-xl border border-border p-3 text-sm", !d.ok && "text-destructive")}>{d.text}</li>))}
      </ul>
    </Card>
  );
}
