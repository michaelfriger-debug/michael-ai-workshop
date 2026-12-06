import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2, Search, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import { ApiError, savedDelete, savedList, type SavedDebateSummary, type SavedSort } from "@/lib/api";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/consult-history")({
  head: () => ({ meta: [{ title: "היסטוריית דיונים · Michael AI" }] }),
  component: ConsultHistoryPage,
});

const SORTS: { id: SavedSort; label: string }[] = [
  { id: "updated", label: "עודכן לאחרונה" }, { id: "created", label: "נוצר לאחרונה" }, { id: "cost", label: "עלות" }, { id: "title", label: "שם" },
];
const STATUS: Record<SavedDebateSummary["status"], { label: string; cls: string }> = {
  done: { label: "הושלם", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  stopped: { label: "נעצר באמצע", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  running: { label: "נקטע באמצע", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
};
const usd = (v: number) => `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}`;
const when = (ms: number) => new Date(ms).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
const modelLabel = (id: string) => id.split("/").pop() ?? id;

function ConsultHistoryPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SavedSort>("updated");
  const [items, setItems] = useState<SavedDebateSummary[] | null>(null);
  const [error, setError] = useState<{ msg: string; denied: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [toDelete, setToDelete] = useState<SavedDebateSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const delRef = useRef(false); // synchronous: several taps send one delete
  const reqRef = useRef(0);

  const load = useCallback(async (qq: string, ss: SavedSort) => {
    const n = ++reqRef.current; setLoading(true);
    try { const r = await savedList(qq, ss); if (n === reqRef.current) { setItems(r.items); setError(null); } }
    catch (e) {
      if (n !== reqRef.current) return;
      const st = e instanceof ApiError ? e.status : undefined;
      setError({ msg: e instanceof ApiError ? e.message : "טעינת ההיסטוריה נכשלה", denied: st === 401 || st === 403 });
    } finally { if (n === reqRef.current) setLoading(false); }
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(q, sort), q ? 300 : 0); return () => clearTimeout(t); }, [q, sort, load]);

  const doDelete = async () => {
    const d = toDelete; if (!d || delRef.current) return;
    delRef.current = true; setDeleting(true);
    try {
      await savedDelete(d.id);
      setItems((xs) => (xs ? xs.filter((x) => x.id !== d.id) : xs)); setToDelete(null);
      toast.success("הדיון נמחק");
    } catch (e) { toast.error(e instanceof ApiError ? e.message : "המחיקה נכשלה"); }
    finally { delRef.current = false; setDeleting(false); }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="היסטוריית דיונים" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6">
          <Link to="/war-room" search={{}} className="flex min-h-11 items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4" /> לחדר ההתייעצות</Link>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative flex-1">
              <Search className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש בדילמות ובתשובות" aria-label="חיפוש דיונים"
                className="h-11 w-full rounded-xl border border-border bg-background pr-9 pl-3 text-base" />
            </label>
            <select value={sort} onChange={(e) => setSort(e.target.value as SavedSort)} aria-label="מיון"
              className="h-11 rounded-xl border border-border bg-background px-3 text-sm">
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>

          {error && (
            <div className={cn("flex items-start gap-2 rounded-xl border p-4 text-sm", error.denied ? "border-amber-500/40 bg-amber-500/10" : "border-rose-500/40 bg-rose-500/10")} role="alert">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <div><b>{error.denied ? "ההיסטוריה זמינה לבעלים המחובר בלבד." : "לא ניתן לטעון את ההיסטוריה."}</b> <span className="text-muted-foreground">{error.msg}</span></div>
            </div>
          )}
          {loading && !items && !error && <div className="flex justify-center p-8"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="טוען" /></div>}
          {items && !error && items.length === 0 && <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{q ? "לא נמצאו דיונים מתאימים." : "עדיין אין דיונים שמורים. כל דיון חדש נשמר אוטומטית."}</p>}

          {items && !error && items.map((d) => (
            <div key={d.id} className="flex items-stretch gap-2 rounded-xl border border-border bg-card">
              <button type="button" onClick={() => void navigate({ to: "/war-room", search: { d: d.id } })} className="min-w-0 flex-1 p-3 text-right">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-bold">{d.title}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs", STATUS[d.status].cls)}>{STATUS[d.status].label}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>עודכן {when(d.updatedAt)}</span>
                  <span>{d.replies} תשובות</span>
                  <span dir="ltr">{usd(d.costUsd)}</span>
                  {d.intensity === "heated" && <span>עימות לוהט</span>}
                  {d.models.length > 0 && <span dir="ltr">{d.models.map(modelLabel).join(" · ")}</span>}
                </div>
              </button>
              <button type="button" onClick={() => setToDelete(d)} aria-label={`מחק את הדיון: ${d.title}`} className="grid w-12 shrink-0 place-items-center border-r border-border text-muted-foreground hover:bg-accent hover:text-rose-600">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          {items && items.length >= 200 && <p className="text-xs text-muted-foreground">מוצגים 200 הדיונים הראשונים. אפשר לצמצם בחיפוש.</p>}
        </div>
      </div>

      <AlertDialog open={!!toDelete} onOpenChange={(o) => { if (!o && !deleting) setToDelete(null); }}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>למחוק את הדיון?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2 text-right text-sm">
                <b>{toDelete?.title}</b>
                <span>הדילמה, התשובות והמצב של הדיון יימחקו מהשרת לצמיתות. אי אפשר לשחזר אותם.</span>
                <span className="text-xs text-muted-foreground">
                  נשארים רק נתונים מספריים לניטור (עלות, זמנים, מודל) ללא תוכן. גיבויים של ספק השרת (Hostinger), אם קיימים, אינם בשליטת המערכת.
                </span>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting} className="min-h-11">ביטול</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(e) => { e.preventDefault(); void doDelete(); }} className="min-h-11 bg-rose-600 text-white hover:bg-rose-700">
              {deleting ? "מוחק…" : "מחק לצמיתות"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
