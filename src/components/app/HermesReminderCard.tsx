import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { isMockMode, isPushEnabled } from "@/lib/api";
import { validateReminder, type ReminderDraft } from "@/lib/hermesReminders";
import { recheckReminder, saveReminder, savedText, type SaveResult } from "@/lib/hermesReminderSave";

type Props = {
  draft: ReminderDraft;
  onCancel: () => void;
  /** Sends the original message to Hermes as a regular chat message. */
  onSendToHermes: () => void;
  /** Called only after the server confirmed the saved job. */
  onSaved: (text: string) => void;
};

export function HermesReminderCard({ draft, onCancel, onSendToHermes, onSaved }: Props) {
  const [subject, setSubject] = useState(draft.subject);
  const [localTime, setLocalTime] = useState(draft.localTime);
  const [status, setStatus] = useState<"draft" | "saving" | "saved" | "uncertain">("draft");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [startedAt, setStartedAt] = useState(0);
  const busy = useRef(false), alive = useRef(true), savedRef = useRef(onSaved);
  savedRef.current = onSaved;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const demo = isMockMode();

  const run = async (job: () => Promise<SaveResult>) => {
    if (busy.current) return;
    busy.current = true;
    setStatus("saving"); setError("");
    try {
      const r = await job();
      if ("job" in r) {
        const push = await isPushEnabled().catch(() => false);
        if (!alive.current) return;
        const text = (demo ? "הדגמה בלבד, לא תישלח תזכורת אמיתית.\n" : "") + savedText(subject, r, push);
        setSaved(text); setStatus("saved");
        savedRef.current(text);
      } else if (r.kind === "failed") { setStatus("draft"); setError(r.message); }
      else { setStartedAt(r.startedAt); setStatus("uncertain"); setError("לא התקבל אישור מהשרת, ולכן ייתכן שהתזכורת נשמרה וייתכן שלא. בדוק שוב לפני ניסיון נוסף, כדי למנוע כפילות."); }
    } catch { setStatus("uncertain"); setStartedAt((v) => v || Date.now()); setError("הבדיקה נכשלה. התזכורת עדיין לא אושרה."); }
    finally { busy.current = false; }
  };
  const save = () => {
    const invalid = validateReminder(subject, localTime);
    if (invalid) { setError(invalid); return; }
    void run(() => saveReminder(subject, localTime));
  };

  const locked = status !== "draft";
  const field = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-base disabled:opacity-60";
  const plain = "min-h-11 rounded-lg px-4 text-sm hover:bg-accent";
  if (status === "saved") return <section aria-label="אישור תזכורת" className="w-full min-w-0 space-y-2 rounded-2xl border border-primary/30 bg-card p-4 text-start">
    <p role="status" className="whitespace-pre-line text-sm">{saved}</p>
    <Link to="/manager" className="text-sm underline">פתח את רשימת המשימות</Link>
  </section>;
  return <section aria-label="אישור תזכורת" className="w-full min-w-0 space-y-3 rounded-2xl border border-primary/30 bg-card p-4 text-start">
    <h3 className="font-medium">אישור תזכורת להרמס</h3>
    <p className="text-xs text-muted-foreground">{demo ? "מצב הדגמה — לא תישלח תזכורת אמיתית." : "זו טיוטה. התזכורת תיקבע רק אחרי לחיצה ואישור מהשרת."}</p>
    <label className="block space-y-1 text-sm">מה להזכיר<input aria-label="מה להזכיר" className={field} value={subject} disabled={locked} onChange={(e) => setSubject(e.target.value)} /></label>
    <label className="block space-y-1 text-sm">מתי — שעון ישראל<input type="datetime-local" dir="ltr" aria-label="מועד התזכורת — שעון ישראל" className={field} value={localTime} disabled={locked} onChange={(e) => setLocalTime(e.target.value)} /></label>
    {!localTime && <p className="text-xs text-muted-foreground">לא זוהה מועד חד־משמעי. בחר תאריך ושעה, או שלח את ההודעה ל־Hermes.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {status === "uncertain"
        ? <><button type="button" onClick={() => { void run(() => recheckReminder(subject, localTime, startedAt)); }} className="min-h-11 rounded-lg bg-primary px-4 text-sm text-primary-foreground">בדוק שוב</button><Link to="/manager" className="flex min-h-11 items-center px-2 text-sm underline">פתח את רשימת המשימות</Link></>
        : <button type="button" disabled={locked} onClick={save} className="min-h-11 rounded-lg bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50">{status === "saving" ? "שומר ובודק מול השרת…" : demo ? "אשר תזכורת בהדגמה" : "קבע תזכורת"}</button>}
      {!locked && <button type="button" onClick={onSendToHermes} className={plain}>שלח ל־Hermes במקום</button>}
      {!locked && <button type="button" onClick={onCancel} className={plain}>בטל טיוטה</button>}
    </div>
  </section>;
}
