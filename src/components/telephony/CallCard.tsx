import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ApiError, getTelOutbound, telDialConfirm, telDialParse, telDialRequest, type TelOutboundCall } from "@/lib/api";

type Props = {
  /** The owner's own words. Empty = a blank form. */
  text: string;
  onClose: () => void;
  /** Only in the chat: the message is not a call request, or the owner prefers Hermes. */
  onSendToHermes?: (() => void) | undefined;
  /** A short line for the chat, without the content of the conversation. */
  onNote?: (text: string) => void;
  onChanged?: () => void;
};
type Approval = { id: string; to: string; name: string; purpose: string; until: number };
type Step = "parse" | "edit" | "approve" | "live" | "failed";

const msg = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);
export const localNumber = (n: string) => n.replace(/^\+972/, "0").replace(/^(0[57]\d)(\d{3})(\d{4})$/, "$1-$2-$3").replace(/^(0[23489])(\d{3})(\d{4})$/, "$1-$2-$3");
const PARSED: Record<string, string> = {
  none: "לא נמצא איש קשר בשם הזה. הקלד את המספר.",
  blocked: "איש הקשר הזה חסום, ולכן אי אפשר לחייג אליו.",
  invalid_number: "זה לא מספר ישראלי תקין. אפשר לחייג רק למספרים בישראל.",
  ambiguous: "יש כמה אנשי קשר מתאימים. בחר למי להתקשר.",
};

/**
 * One outbound call, from the request to its result. The server stores the number and the purpose; the approval step shows exactly what is stored.
 * A message, a render or a timer never dials: only the click on "אשר וחייג" does, once per approval.
 */
export function CallCard({ text, onClose, onSendToHermes, onNote, onChanged }: Props) {
  const [step, setStep] = useState<Step>(text ? "parse" : "edit");
  const [name, setName] = useState("");
  const [to, setTo] = useState("");
  const [purpose, setPurpose] = useState("");
  const [options, setOptions] = useState<{ to: string; name: string }[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [words, setWords] = useState<string[]>([]); // words of the purpose that the server does not know; only the owner can approve them
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [left, setLeft] = useState(0);
  const [callId, setCallId] = useState("");
  const [call, setCall] = useState<TelOutboundCall | null>(null);
  const [retryable, setRetryable] = useState(false);
  const lock = useRef(false), alive = useRef(true), noted = useRef(false);
  const cb = useRef({ onSendToHermes, onNote, onChanged });
  cb.current = { onSendToHermes, onNote, onChanged };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!text) return;
    let live = true;
    telDialParse(text).then((r) => {
      if (!live) return;
      if (r.status === "unrecognized") { if (cb.current.onSendToHermes) cb.current.onSendToHermes(); else { setError("לא הבנתי למי להתקשר. מלא את הפרטים."); setStep("edit"); } return; }
      setPurpose(r.purpose); setName(r.name ?? "");
      if (r.status === "ok") setTo(localNumber(r.to));
      if (r.status === "ambiguous") setOptions(r.options);
      setNote([PARSED[r.status] ?? "", r.later ? "אי אפשר לתזמן שיחה למועד מאוחר. השיחה תצא רק כשתאשר אותה כאן." : ""].filter(Boolean).join(" "));
      setStep("edit");
    }).catch((e) => {
      if (!live) return;
      // A server without this feature: the message goes to Hermes as before.
      if (e instanceof ApiError && e.status === 404 && cb.current.onSendToHermes) { cb.current.onSendToHermes(); return; }
      setError(msg(e, "לא הצלחתי לפענח את הבקשה. מלא את הפרטים.")); setStep("edit");
    });
    return () => { live = false; };
  }, [text]);

  useEffect(() => {
    if (step !== "approve" || !approval) return;
    const tick = () => { const l = Math.max(0, Math.ceil((approval.until - Date.now()) / 1000)); setLeft(l); if (l === 0 && !lock.current) { setApproval(null); setStep("edit"); setError("האישור פג אחרי 2 דקות. לא חויג דבר. אפשר לבקש אישור חדש."); } };
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [step, approval]);

  const refresh = useCallback(async () => {
    try { const c = (await getTelOutbound()).calls.find((x) => x.id === callId || x.conversationId === callId); if (alive.current && c) setCall(c); } catch { /* the next round tries again */ }
  }, [callId]);
  const done = !!call && !call.active && (call.summaryReady || !call.outcome);
  useEffect(() => {
    if (step !== "live" || done) return;
    void refresh();
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [step, done, refresh]);
  useEffect(() => {
    if (!call || call.active || noted.current) return;
    noted.current = true;
    cb.current.onNote?.(`השיחה אל ${call.name || localNumber(call.to)}: ${call.outcomeText}. הסיכום המלא נמצא בטלפוניה, תחת היסטוריה, יוצאות.`);
    cb.current.onChanged?.();
  }, [call]);

  const once = async (job: () => Promise<void>) => { if (lock.current) return; lock.current = true; setBusy(true); setError(""); setWords([]); try { await job(); } finally { lock.current = false; if (alive.current) setBusy(false); } };
  const request = (okWords: string[] = []) => {
    if (!/\p{L}{2}/u.test(name)) { setError("כתוב את שם האדם או העסק. מאיה חייבת לוודא עם מי היא מדברת."); return; }
    if (!to.trim()) { setError("חסר מספר טלפון."); return; }
    if ((purpose.match(/\p{L}/gu) ?? []).length < 3) { setError("כתוב מה לשאול או למסור. מאיה תדבר רק על זה."); return; }
    void once(async () => {
      try {
        const r = await telDialRequest(to, purpose, name, okWords);
        if (!alive.current) return;
        setApproval({ id: r.approval_id, to: r.to, name: r.name ?? "", purpose: r.purpose ?? "", until: Date.now() + r.expires_in * 1000 }); setLeft(r.expires_in); setNote(""); setOptions([]); setStep("approve");
      } catch (e) {
        if (!alive.current) return;
        const b = e instanceof ApiError ? e.body : undefined, w = Array.isArray(b?.["words"]) ? b["words"].filter((x): x is string => typeof x === "string") : [];
        if (e instanceof ApiError && e.apiCode === "purpose_unclear") setWords(w);
        setError(msg(e, "הבקשה נכשלה. לא חויג דבר.") + (b?.["category"] ? ` (${String(b["category"])})` : ""));
      }
    });
  };
  const confirm = () => {
    if (!approval) return;
    const a = approval;
    void once(async () => {
      try {
        const r = await telDialConfirm(a.id, a.to, a.purpose);
        cb.current.onNote?.(`מאיה מתקשרת אל ${a.name || localNumber(a.to)}. התוצאה תגיע בהתראה.`);
        cb.current.onChanged?.();
        if (alive.current) { setCallId(r.call_id); setStep("live"); }
      } catch (e) {
        cb.current.onChanged?.();
        if (!alive.current) return;
        // A known refusal of the server means that no call went out. Anything else may have, so no new attempt is offered here.
        // "tel_failed" is an internal error that can also happen after the provider was asked.
        const refused = e instanceof ApiError && !!e.apiCode && !["provider_unknown", "used", "tel_failed"].includes(e.apiCode);
        setRetryable(refused); setApproval(null); setStep("failed");
        setError(refused ? msg(e, "") : "לא ברור אם השיחה יצאה. לא מחייגים שוב לבד. בדוק בטלפוניה, תחת היסטוריה, יוצאות.");
      }
    });
  };

  const box = "w-full min-w-0 space-y-3 rounded-2xl border border-primary/30 bg-card p-4 text-start";
  const field = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-base disabled:opacity-60";
  const main = "min-h-11 rounded-lg bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50";
  const plain = "min-h-11 rounded-lg px-4 text-sm hover:bg-accent disabled:opacity-50";
  const alert = error && <p role="alert" className="text-sm text-destructive">{error}</p>;

  if (step === "parse") return <section aria-label="בקשת שיחה" className={box}><p role="status" className="text-sm text-muted-foreground">קורא את הבקשה…</p></section>;
  if (step === "failed") return <section aria-label="בקשת שיחה" className={box}>
    <h3 className="font-medium">{retryable ? "השיחה לא יצאה" : "מצב השיחה לא ידוע"}</h3>{alert}
    <div className="flex flex-wrap gap-2">{retryable && <button type="button" className={main} onClick={() => { setError(""); setStep("edit"); }}>חזור לפרטים</button>}<button type="button" className={plain} onClick={onClose}>סגור</button></div>
  </section>;
  if (step === "live") return <section aria-label="מצב השיחה" className={box}>
    <h3 className="font-medium">{call?.name || approval?.name || "שיחה יוצאת"} <span dir="ltr" className="text-sm font-normal text-muted-foreground">{localNumber(call?.to || approval?.to || "")}</span></h3>
    <p role="status" className="text-sm">{call?.outcomeText || "מחייגת או בשיחה"}</p>
    {call && !call.active && call.summary && <p className="whitespace-pre-line text-sm">{call.summary}</p>}
    <div className="flex flex-wrap gap-2"><Link to="/telephony" className="flex min-h-11 items-center px-2 text-sm underline">פתח טלפוניה</Link><button type="button" className={plain} onClick={onClose}>סגור</button></div>
  </section>;
  if (step === "approve" && approval) return <section role="alertdialog" aria-label="אישור חיוג" className={box.replace("border border-primary/30", "border-2 border-primary")}>
    <h3 className="font-medium">לאשר שיחה אחת?</h3>
    <dl className="space-y-2 text-sm">
      <div><dt className="text-muted-foreground">אל</dt><dd className="text-base font-medium">{approval.name && <>{approval.name} </>}<span dir="ltr">{localNumber(approval.to)}</span></dd></div>
      <div><dt className="text-muted-foreground">מטרה</dt><dd className="text-base">{approval.purpose}</dd></div>
    </dl>
    <p className="text-xs text-muted-foreground">מאיה תאמר שהיא עוזרת בינה מלאכותית שלך, ותגיד למה היא מתקשרת רק אחרי שמי שענה אמר את השם. האישור תקף לשיחה אחת, עוד {left} שניות.</p>
    {alert}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} className={main} onClick={confirm}>{busy ? "מחייגת…" : "אשר וחייג"}</button>
      <button type="button" disabled={busy} className={plain} onClick={() => { setApproval(null); setStep("edit"); }}>שנה פרטים</button>
      <button type="button" disabled={busy} className={plain} onClick={onClose}>בטל</button>
    </div>
  </section>;
  return <section aria-label="בקשת שיחה" className={box}>
    <h3 className="font-medium">בקשה למאיה להתקשר</h3>
    {note && <p role="status" className="text-sm">{note}</p>}
    {options.length > 0 && <div role="group" aria-label="בחר למי להתקשר" className="flex flex-wrap gap-2">{options.map((o) => <button key={o.to} type="button" className="min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent" onClick={() => { setName(o.name); setTo(localNumber(o.to)); setOptions([]); setNote(""); }}>{o.name} <span dir="ltr" className="text-muted-foreground">{localNumber(o.to)}</span></button>)}</div>}
    <label className="block space-y-1 text-sm">למי<input aria-label="שם היעד" className={field} value={name} maxLength={40} disabled={busy} onChange={(e) => setName(e.target.value)} /><span className="block text-xs text-muted-foreground">השם שבו האדם או העסק מציג את עצמו. בשם כמו "אמא" מאיה לא תוכל לוודא מי ענה.</span></label>
    <label className="block space-y-1 text-sm">מספר טלפון<input aria-label="מספר לחיוג" dir="ltr" inputMode="tel" className={field} value={to} disabled={busy} onChange={(e) => setTo(e.target.value)} /></label>
    <label className="block space-y-1 text-sm">מה לשאול או למסור<textarea aria-label="מטרת השיחה" rows={2} maxLength={300} className={field} value={purpose} disabled={busy} onChange={(e) => { setPurpose(e.target.value); setWords([]); }} /></label>
    {alert}
    {words.length > 0 && <div role="group" aria-label="מילים לבדיקה" className="space-y-2 rounded-lg border border-border p-3 text-sm"><p>המילים: <strong>{words.join(", ")}</strong></p><button type="button" disabled={busy} className={plain} onClick={() => request(words)}>המילים בסדר, המשך</button></div>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} className={main} onClick={() => request()}>{busy ? "בודק…" : "המשך לאישור"}</button>
      {onSendToHermes && <button type="button" disabled={busy} className={plain} onClick={onSendToHermes}>שלח ל־Hermes במקום</button>}
      <button type="button" disabled={busy} className={plain} onClick={onClose}>בטל</button>
    </div>
    <p className="text-xs text-muted-foreground">עדיין לא מחייגים. בשלב הבא יוצגו המספר והמטרה לאישור.</p>
  </section>;
}
