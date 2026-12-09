import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { createManagerJob, isMockMode } from "@/lib/api";
import { reminderInstant, validateReminder, type ReminderDraft } from "@/lib/hermesReminders";

export function HermesReminderCard({ draft, onCancel }: { draft: ReminderDraft; onCancel: () => void }) {
  const [subject, setSubject] = useState(draft.subject);
  const [localTime, setLocalTime] = useState(draft.localTime);
  const [deliver, setDeliver] = useState("local");
  const [status, setStatus] = useState<"draft" | "saving" | "saved" | "uncertain">("draft");
  const [error, setError] = useState("");
  const submitted = useRef(false);
  const demo = isMockMode();
  const save = async () => {
    if (submitted.current || !demo) return;
    const invalid = validateReminder(subject, localTime);
    if (invalid) { setError(invalid); return; }
    submitted.current = true;
    setStatus("saving"); setError("");
    try {
      // ISO scheduling is only exercised in the existing manager demo until the VPS contract is supplied.
      await createManagerJob({ name: subject.trim(), schedule: reminderInstant(localTime)!.toISOString(), prompt: `הזכר למיכאל: ${subject.trim()}`, deliver });
      setStatus("saved");
    } catch {
      setStatus("uncertain");
      setError("לא התקבל אישור שמירה. בדוק במנהל המשימות לפני ניסיון נוסף כדי למנוע כפילות.");
    }
  };
  const locked = status !== "draft";
  const field = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-base disabled:opacity-60";
  return <section aria-label="אישור תזכורת" className="w-full min-w-0 space-y-3 rounded-2xl border border-primary/30 bg-card p-4 text-start">
    <h3 className="font-medium">{status === "saved" ? "התזכורת נשמרה בהדגמה בלבד" : "אישור תזכורת להרמס"}</h3>
    <p className="text-xs text-muted-foreground">{demo ? "מצב הדגמה — לא תישלח תזכורת אמיתית." : "שמירה אמיתית ממתינה לאימות תזמון חד־פעמי בשרת. הטיוטה עדיין לא נקבעה."}</p>
    <label className="block space-y-1 text-sm">מה להזכיר<input aria-label="מה להזכיר" className={field} value={subject} disabled={locked} onChange={(e) => setSubject(e.target.value)} /></label>
    <label className="block space-y-1 text-sm">מתי — שעון ישראל<input type="datetime-local" dir="ltr" aria-label="מועד התזכורת — שעון ישראל" className={field} value={localTime} disabled={locked} onChange={(e) => setLocalTime(e.target.value)} /></label>
    {!localTime && <p className="text-xs text-muted-foreground">לא זוהה מועד חד־משמעי. בחר תאריך ושעה לפני האישור.</p>}
    <label className="block space-y-1 text-sm">יעד התראה<select aria-label="יעד התזכורת" className={field} value={deliver} disabled={locked} onChange={(e) => setDeliver(e.target.value)}><option value="local">התראות באתר</option><option value="telegram">טלגרם</option></select></label>
    <p className="text-xs text-muted-foreground">התראות באתר אינן אישור לקבלת פוש במכשיר. מסירה לטלגרם תלויה בחיבור השרת.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {status === "saved" ? <p role="status" className="text-sm">מועד ההדגמה: {localTime.replace("T", " ")} (שעון ישראל). <Link to="/manager" className="underline">פתח מנהל משימות</Link></p> : <div className="flex flex-wrap gap-2">
      <button type="button" disabled={locked || !demo} onClick={() => { void save(); }} className="min-h-11 rounded-lg bg-primary px-4 text-sm text-primary-foreground disabled:opacity-50">{status === "saving" ? "שומר…" : demo ? "אשר תזכורת בהדגמה" : "קבע תזכורת — ממתין לחיבור"}</button>
      {!locked && <button type="button" onClick={onCancel} className="min-h-11 rounded-lg px-4 text-sm hover:bg-accent">בטל טיוטה</button>}
      {status === "uncertain" && <Link to="/manager" className="text-sm underline">בדוק במנהל המשימות</Link>}
    </div>}
  </section>;
}