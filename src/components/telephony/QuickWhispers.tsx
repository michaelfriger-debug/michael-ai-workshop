import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Btn, inputCls } from '@/components/app/ui';
import { addQuickWhisper, removeQuickWhisper, type QuickWhisper } from '@/lib/telephonyWhispers';

export function QuickWhispers({ whispers, onChange }: {
  whispers: QuickWhisper[];
  onChange: (list: QuickWhisper[]) => void;
}) {
  const [newText, setNewText] = useState('');
  const [draft, setDraft] = useState('');
  return (
    <section aria-label="לחישות למאיה" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="font-bold">לחישות למאיה</h2>
        <p className="mt-1 text-sm text-muted-foreground">בחר הנחיה מוכנה או כתוב בעצמך. אפשר להוסיף ולהסיר הנחיות ללא הגבלת כמות.</p>
      </div>
      <p className="rounded-lg bg-muted p-3 text-sm">הכנת הנחיות בלבד: שליחת לחישה, תמלול חי והשתלטות אינם מחוברים לשרת. הרשימה זמנית ותתאפס ביציאה מהעמוד או ברענון.</p>
      <ul className="space-y-2">
        {whispers.map((item) => (
          <li key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Btn className="min-w-0 justify-start whitespace-normal break-words text-start" onClick={() => setDraft(item.text)}>{item.text}</Btn>
            <Btn variant="ghost" aria-label={`הסר הנחיה: ${item.text}`} onClick={() => onChange(removeQuickWhisper(whispers, item.id))}><Trash2 className="size-4" aria-hidden /></Btn>
          </li>
        ))}
      </ul>
      {whispers.length === 0 && <p className="text-sm text-muted-foreground">אין הנחיות מוכנות. אפשר להוסיף כאן את הראשונה.</p>}
      <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={(event) => {
        event.preventDefault();
        if (!newText.trim()) return;
        onChange(addQuickWhisper(whispers, newText));
        setNewText('');
      }}>
        <input aria-label="הנחיה חדשה" placeholder="הקלד הנחיה להוספה לרשימה" value={newText} onChange={(event) => setNewText(event.target.value)} className={inputCls} />
        <Btn type="submit" disabled={!newText.trim()}><Plus className="size-4" aria-hidden />הוסף הנחיה</Btn>
      </form>
      <div className="space-y-2">
        <label htmlFor="maya-whisper-draft" className="text-sm font-medium">לחישה חופשית למאיה</label>
        <textarea id="maya-whisper-draft" placeholder="כתוב הנחיה או בחר מהכפתורים למעלה" value={draft} onChange={(event) => setDraft(event.target.value)} className={`${inputCls} min-h-24`} />
        <p className="text-xs text-muted-foreground">בחירה בכפתור רק ממלאת את הטיוטה; היא לא נשלחת למאיה.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Btn disabled title="נדרש חיבור מאומת לשרת">שלח לחישה — לא מחובר</Btn>
          <Btn disabled title="נדרש חיבור מאומת לשיחה">השתלט על השיחה — לא מחובר</Btn>
        </div>
      </div>
    </section>
  );
}