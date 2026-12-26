import { useEffect, useState } from "react";
import { getReminderDeliveries, type ReminderDelivery } from "@/lib/api";
import { israelText } from "@/lib/hermesReminderSave";

const REASON: Record<string, string> = { no_device: "אין מכשיר רשום ל־Push", too_late: "עבר יותר מדי זמן מהמועד", push_unreachable: "שירות ה־Push לא זמין" };

/** The wording never claims that a phone got the message: the server only knows that the push service took it. */
export function deliveryText(d: ReminderDelivery): string {
  const why = d.reason ? REASON[d.reason] ?? "שירות ה־Push דחה את השליחה" : "";
  if (d.state === "accepted") return `נמסרה לשירות ה־Push${d.devices > 1 ? ` (${d.devicesAccepted} מתוך ${d.devices} מכשירים)` : ""}. אין אישור שהופיעה במכשיר.`;
  if (d.state === "waiting") return `ממתינה למסירה${why ? `: ${why}` : ""}. השרת ממשיך לנסות.`;
  return `לא נמסרה${why ? `: ${why}` : ""}.`;
}

export function ReminderDeliveries() {
  const [list, setList] = useState<ReminderDelivery[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => getReminderDeliveries().then((l) => { if (live) { setList(l); setError(false); } }, () => { if (live) setError(true); });
    void load();
    const t = setInterval(() => { void load(); }, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  if (error) return <p role="alert" className="text-sm text-destructive">לא ניתן לקרוא כרגע את מצב המסירה של התזכורות.</p>;
  if (!list?.length) return null;
  return <section aria-label="מסירת תזכורות" className="space-y-2">
    <h2 className="text-sm font-medium">תזכורות שהגיע זמנן</h2>
    <ul className="space-y-2">
      {list.map((d) => <li key={d.jobId + d.dueAt} className="rounded-xl border border-border bg-card p-3">
        <div className="font-medium">{d.text}</div>
        <div className="text-xs text-muted-foreground">מועד: {israelText(d.dueAt)}</div>
        <div className="mt-1 text-sm">{deliveryText(d)}</div>
      </li>)}
    </ul>
  </section>;
}
