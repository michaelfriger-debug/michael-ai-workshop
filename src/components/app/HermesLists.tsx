import { useState } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { addItemTo, createList, deleteList, removeItem, toggleItem, useHermesLists } from "@/lib/hermesLists";

export function HermesLists() {
  const lists = useHermesLists();
  const [open, setOpen] = useState(true);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const [newName, setNewName] = useState<string | null>(null);
  const active = lists.find((l) => l.id === activeId) ?? lists[0];
  const left = (n: number) => (n ? ` (${n})` : "");

  return (
    <section aria-label="רשימות ומשימות" className="border-b border-border bg-card/60 px-3 py-2">
      <div className="flex items-center gap-1 overflow-x-auto">
        {lists.map((l) => (
          <button key={l.id} type="button" onClick={() => { setActiveId(l.id); setOpen(true); }}
            className={`min-h-9 shrink-0 rounded-full px-3 text-sm ${active?.id === l.id ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-accent"}`}>
            {l.name}{left(l.items.filter((i) => !i.done).length)}
          </button>
        ))}
        {newName === null ? (
          <button type="button" aria-label="רשימה חדשה" onClick={() => setNewName("")} className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-accent"><Plus className="size-4" /></button>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); if (newName.trim()) createList(newName); setNewName(null); }}>
            <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} onBlur={() => setNewName(null)} placeholder="שם רשימה" className="h-9 w-32 rounded-full border border-border bg-background px-3 text-sm" />
          </form>
        )}
        <button type="button" aria-label={open ? "קפל" : "פתח"} onClick={() => setOpen((v) => !v)} className="ms-auto grid size-9 shrink-0 place-items-center rounded-full hover:bg-accent">
          {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
      </div>
      {open && active && (
        <div className="mt-2 max-h-48 overflow-y-auto">
          <ul className="space-y-1">
            {active.items.map((i) => (
              <li key={i.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={i.done} onChange={() => toggleItem(active.id, i.id)} className="size-5" aria-label={i.text} />
                <span className={`flex-1 ${i.done ? "text-muted-foreground line-through" : ""}`}>{i.text}</span>
                <button type="button" aria-label="הסר" onClick={() => removeItem(active.id, i.id)} className="grid size-8 place-items-center rounded hover:bg-accent"><X className="size-3.5" /></button>
              </li>
            ))}
            {!active.items.length && <li className="text-sm text-muted-foreground">הרשימה ריקה. אפשר לכתוב להרמס „תוסיף חלב לרשימת קניות".</li>}
          </ul>
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { addItemTo(active.id, draft); setDraft(""); } }}>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="פריט חדש…" className="h-10 flex-1 rounded-lg border border-border bg-background px-3 text-sm" />
            {active.id !== "tasks" && <button type="button" onClick={() => { if (confirm(`למחוק את ${active.name}?`)) deleteList(active.id); }} className="h-10 rounded-lg px-3 text-sm text-destructive hover:bg-accent">מחק רשימה</button>}
          </form>
        </div>
      )}
    </section>
  );
}
