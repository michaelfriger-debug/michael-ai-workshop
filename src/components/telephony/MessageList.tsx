import { useState } from "react";
import { Trash2, Pencil, Undo2, RotateCcw } from "lucide-react";
import { Btn } from "@/components/app/ui";
import { cn } from "@/lib/utils";
import type { TelAction, TelCategory, TelMessage, TelUrgency } from "@/lib/api";

export const CAT_LABEL: Record<TelCategory, string> = { personal: "אישי", work: "עבודה", support: "תמיכה טכנית", message: "הודעה רגילה", spam: "ספאם" };
export const URG_LABEL: Record<TelUrgency, string> = { high: "דחוף", normal: "רגיל", low: "נמוך" };
export const ACT_LABEL: Record<TelAction, string> = { callback: "להתקשר חזרה", reply: "להשיב בהודעה", review: "לבדוק", info: "לידיעה בלבד" };
const CATS = Object.keys(CAT_LABEL) as TelCategory[];
const URGS: TelUrgency[] = ["high", "normal", "low"];
const ACTS = Object.keys(ACT_LABEL) as TelAction[];
const fmtTime = (t: number) => new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });

export type MessageChange = { category?: TelCategory; urgency?: TelUrgency; action?: TelAction } | { reset: true };
interface Props {
  messages: TelMessage[];
  /** Server triage switch. OFF: the list is exactly the old one (every message, no categories, no edit, no spam area). */
  triage: boolean;
  busy: boolean;
  onEdit: (id: string, change: MessageChange) => void;
  onDelete: (id: string) => void;
}

const sel = "min-h-11 rounded-lg border border-border bg-background px-2 text-sm";
const catOf = (m: TelMessage): TelCategory => (m.category && m.category in CAT_LABEL ? m.category : "message");
const urgOf = (m: TelMessage): TelUrgency => (m.urgency === "high" || m.urgency === "low" ? m.urgency : "normal");

function Row({ m, triage, busy, onEdit, onDelete }: { m: TelMessage } & Omit<Props, "messages">) {
  const [editing, setEditing] = useState(false);
  const cat = catOf(m), urg = urgOf(m), manual = m.manual ?? {};
  const edited = !!(manual.category || manual.urgency || manual.action);
  const claimedOnly = m.triage?.urgSource === "claimed" && urg === "high" && !manual.urgency;
  return (
    <li className="rounded-xl border border-border p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {m.name || "מתקשר"} <span className="text-xs text-muted-foreground" dir="ltr" title="מספר המתקשר אינו הוכחה לזהות">{m.callback}</span>
            {!triage && urg === "high" && <span className="ms-2 text-xs text-destructive">דחוף</span>}
            {!triage && m.source === "post_call" && <span className="ms-2 text-xs text-muted-foreground">{m.complete ? "שוחזרה מסיכום השיחה" : "לבדיקה: חסרים פרטים"}</span>}
            {!triage && m.source === "browser" && <span className="ms-2 text-xs text-muted-foreground">מהדפדפן</span>}
          </p>
          {triage && (
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <span data-testid="cat-badge" className="rounded-full border border-border px-2 py-0.5">{CAT_LABEL[cat]}</span>
              <span data-testid="urg-badge" className={cn("rounded-full px-2 py-0.5", urg === "high" ? "bg-destructive/10 text-destructive" : urg === "low" ? "bg-muted text-muted-foreground" : "border border-border")}>דחיפות: {URG_LABEL[urg]}</span>
              {m.source === "browser" && <span className="text-muted-foreground">מהדפדפן</span>}
              {m.source === "post_call" && <span className="text-muted-foreground">{m.complete ? "שוחזרה מסיכום השיחה" : "לבדיקה: חסרים פרטים"}</span>}
              {edited && <span className="text-muted-foreground">שונה ידנית</span>}
            </p>
          )}
          <p className="text-sm">{m.subject}</p>
          {m.text && <p className="text-sm text-muted-foreground">{m.text}</p>}
          {triage && m.action && cat !== "spam" && <p className="text-sm">פעולה נדרשת: {ACT_LABEL[m.action as TelAction] ?? ""}</p>}
          {triage && claimedOnly && <p className="text-xs text-muted-foreground">המתקשר הצהיר שזה דחוף. התוכן לא אישר זאת.</p>}
          <p className="text-xs text-muted-foreground">{fmtTime(m.at)}</p>
        </div>
        {triage && <Btn variant="ghost" aria-label="ערוך סיווג" aria-expanded={editing} disabled={busy} onClick={() => setEditing((v) => !v)}><Pencil className="size-4" /></Btn>}
        <Btn variant="ghost" aria-label="מחק הודעה" disabled={busy} onClick={() => onDelete(m.id)}><Trash2 className="size-4" /></Btn>
      </div>
      {triage && editing && (
        <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-border pt-2">
          <label className="text-xs">קטגוריה
            <select aria-label="קטגוריה" className={cn(sel, "mt-1 block")} value={cat} disabled={busy} onChange={(e) => onEdit(m.id, { category: e.target.value as TelCategory })}>
              {CATS.map((c) => <option key={c} value={c}>{CAT_LABEL[c]}</option>)}
            </select>
          </label>
          <label className="text-xs">דחיפות
            <select aria-label="דחיפות" className={cn(sel, "mt-1 block")} value={urg} disabled={busy} onChange={(e) => onEdit(m.id, { urgency: e.target.value as TelUrgency })}>
              {URGS.map((u) => <option key={u} value={u}>{URG_LABEL[u]}</option>)}
            </select>
          </label>
          <label className="text-xs">פעולה
            <select aria-label="פעולה" className={cn(sel, "mt-1 block")} value={m.action || ""} disabled={busy} onChange={(e) => onEdit(m.id, { action: e.target.value as TelAction })}>
              {!m.action && <option value="" disabled>לא נקבעה</option>}
              {ACTS.map((a) => <option key={a} value={a}>{ACT_LABEL[a]}</option>)}
            </select>
          </label>
          {edited && <Btn variant="outline" disabled={busy} onClick={() => onEdit(m.id, { reset: true })}><RotateCcw className="size-4" aria-hidden />חזור לאוטומטי</Btn>}
        </div>
      )}
    </li>
  );
}

export function MessageList({ messages, triage, busy, onEdit, onDelete }: Props) {
  if (!triage) {
    return (
      <ul className="space-y-2">
        {messages.length === 0 && <li className="text-sm text-muted-foreground">אין הודעות.</li>}
        {messages.map((m) => <Row key={m.id} m={m} triage={false} busy={busy} onEdit={onEdit} onDelete={onDelete} />)}
      </ul>
    );
  }
  const spam = messages.filter((m) => catOf(m) === "spam");
  // urgent first, then newest first; the server already sends newest first, so the sort is stable on time
  const main = messages.filter((m) => catOf(m) !== "spam").map((m, i) => ({ m, i })).sort((a, b) => (urgOf(b.m) === "high" ? 1 : 0) - (urgOf(a.m) === "high" ? 1 : 0) || a.i - b.i).map((x) => x.m);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">מספר המתקשר אינו הוכחה לזהות, גם כשהוא של איש קשר מוכר. הסיווג אוטומטי ואפשר לשנות אותו ידנית; שינוי ידני תמיד גובר.</p>
      <ul className="space-y-2" aria-label="הודעות">
        {main.length === 0 && <li className="text-sm text-muted-foreground">אין הודעות.</li>}
        {main.map((m) => <Row key={m.id} m={m} triage busy={busy} onEdit={onEdit} onDelete={onDelete} />)}
      </ul>
      {spam.length > 0 && (
        <details className="rounded-xl border border-dashed border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">ספאם ({spam.length}) · ללא התראות</summary>
          <ul className="mt-2 space-y-2" aria-label="ספאם">
            {spam.map((m) => (
              <li key={m.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{m.name || "מתקשר"} <span className="text-xs text-muted-foreground" dir="ltr">{m.callback}</span></p>
                    <p className="text-sm">{m.subject}</p>
                    {m.text && <p className="text-sm text-muted-foreground">{m.text}</p>}
                    <p className="text-xs text-muted-foreground">{fmtTime(m.at)}</p>
                  </div>
                  <Btn variant="outline" disabled={busy} onClick={() => onEdit(m.id, { category: "message" })}><Undo2 className="size-4" aria-hidden />שחזר</Btn>
                  <Btn variant="ghost" aria-label="מחק הודעה" disabled={busy} onClick={() => onDelete(m.id)}><Trash2 className="size-4" /></Btn>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
