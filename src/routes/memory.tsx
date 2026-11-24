import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Brain, Check, Loader2, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { getMemFiles, restoreMemFile, saveMemFile, type MemAgent, type MemFile } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/memory")({
  head: () => ({ meta: [{ title: "זיכרון סוכנים · Michael AI" }, { name: "description", content: "מה Hermes ו-OpenClaw זוכרים עליך" }, { property: "og:title", content: "זיכרון סוכנים · Michael AI" }, { property: "og:description", content: "מה Hermes ו-OpenClaw זוכרים עליך" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: MemoryPage,
});

const HINTS: Record<string, string> = {
  user: "מי אתה ומה אתה מעדיף. הסוכן קורא את זה בכל שיחה.",
  memory: "מה שהסוכן למד ושמר לעצמו עם הזמן.",
  soul: "האישיות והסגנון של הסוכן.",
  identity: "השם והזהות של הסוכן.",
};
const AGENTS: { id: MemAgent; label: string }[] = [{ id: "hermes", label: "Hermes" }, { id: "openclaw", label: "OpenClaw" }];
const verTime = (name: string) => {
  const ts = Number(/-(\d+)\.md$/.exec(name)?.[1]);
  return ts ? new Date(ts).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : name;
};

function MemoryPage() {
  const [agent, setAgent] = useState<MemAgent>("hermes");
  const [files, setFiles] = useState<MemFile[]>([]);
  const [key, setKey] = useState("user");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async (a: MemAgent, k?: string) => {
    setLoading(true);
    try {
      const list = await getMemFiles(a);
      setFiles(list);
      const cur = list.find((f) => f.key === (k ?? key)) ?? list[0];
      if (cur) { setKey(cur.key); setDraft(cur.text); }
    } catch (e) { toast.error(e instanceof Error ? e.message : "טעינת הזיכרון נכשלה"); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(agent, "user"); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [agent]);

  const cur = files.find((f) => f.key === key);
  const dirty = !!cur && draft !== cur.text;
  const over = !!cur && cur.limit > 0 && draft.length > cur.limit;
  const pick = (k: string) => {
    if (dirty && !window.confirm("יש שינויים שלא נשמרו. לעבור בכל זאת?")) return;
    const f = files.find((x) => x.key === k);
    if (f) { setKey(k); setDraft(f.text); }
  };
  const switchAgent = (a: MemAgent) => {
    if (a === agent) return;
    if (dirty && !window.confirm("יש שינויים שלא נשמרו. לעבור בכל זאת?")) return;
    setAgent(a);
  };

  const save = async () => {
    if (!cur || over) return;
    setBusy(true);
    try { await saveMemFile(agent, cur.key, draft); toast.success("נשמר. נוצר גיבוי של הגרסה הקודמת"); await load(agent, cur.key); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השמירה נכשלה"); }
    finally { setBusy(false); }
  };
  const restore = async (name: string) => {
    if (!cur || !window.confirm(`לשחזר את הגרסה מ-${verTime(name)}? הגרסה הנוכחית תגובה.`)) return;
    setBusy(true);
    try { await restoreMemFile(agent, cur.key, name); toast.success("הגרסה שוחזרה"); await load(agent, cur.key); }
    catch (e) { toast.error(e instanceof Error ? e.message : "השחזור נכשל"); }
    finally { setBusy(false); }
  };

  const pill = (active: boolean) => cn("min-h-11 rounded-lg border border-border px-4 text-sm hover:bg-accent", active && "border-primary bg-accent font-medium");

  return (
    <>
      <PageHeader title="זיכרון סוכנים" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl space-y-3 p-4 md:p-6">
          <div className="flex items-center gap-2">
            <Brain className="size-5 text-muted-foreground" aria-hidden />
            <p className="flex-1 text-sm text-muted-foreground">מה כל סוכן זוכר עליך. אפשר לערוך, והגרסה הקודמת נשמרת תמיד.</p>
          </div>

          <div className="flex gap-2">
            {AGENTS.map((a) => <button key={a.id} type="button" onClick={() => switchAgent(a.id)} aria-pressed={agent === a.id} className={pill(agent === a.id)}>{a.label}</button>)}
          </div>

          <div className="flex flex-wrap gap-2">
            {files.map((f) => <button key={f.key} type="button" onClick={() => pick(f.key)} aria-pressed={key === f.key} className={pill(key === f.key)}>{f.label}</button>)}
          </div>

          {loading && <p className="text-sm text-muted-foreground">טוען…</p>}
          {!loading && cur && (
            <div className="space-y-2 rounded-xl border border-border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">{HINTS[cur.key] ?? ""}</span>
                <span className={cn("shrink-0 text-xs", over ? "text-destructive" : "text-muted-foreground")}>
                  <bdi dir="ltr">{draft.length}{cur.limit ? ` / ${cur.limit}` : ""}</bdi> תווים
                </span>
              </div>
              {!cur.exists && <p className="text-xs text-muted-foreground">הקובץ עדיין לא קיים. כשתשמור, הוא ייווצר.</p>}
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={12} aria-label={cur.label}
                className="w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-base outline-none focus:ring-1 focus:ring-ring" />
              {over && <p className="text-xs text-destructive">הטקסט ארוך מהמגבלה של הסוכן. קצר אותו כדי לשמור.</p>}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => { void save(); }} disabled={busy || !dirty || over}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} שמור
                </button>
                {dirty && <button type="button" onClick={() => setDraft(cur.text)} className="min-h-11 rounded-lg px-4 text-sm hover:bg-accent">בטל שינויים</button>}
              </div>
              {cur.versions.length > 0 && (
                <div className="border-t border-border pt-2">
                  <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground"><RotateCcw className="size-3.5" /> גרסאות קודמות</div>
                  <div className="flex flex-wrap gap-2">
                    {cur.versions.slice(0, 5).map((v) => (
                      <button key={v} type="button" disabled={busy} onClick={() => { void restore(v); }} className="min-h-11 rounded-lg border border-border px-3 text-xs hover:bg-accent disabled:opacity-50">{verTime(v)}</button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
