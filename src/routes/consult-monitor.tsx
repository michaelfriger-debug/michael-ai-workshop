import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import { ApiError, consultAckAlert, consultMonitor, type ConsultMonGroup, type ConsultMonitor } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/consult-monitor")({
  head: () => ({ meta: [{ title: "ניטור חדר ההתייעצות · Michael AI" }] }),
  component: ConsultMonitorPage,
});

const PERIODS = [1, 7, 30] as const;
const PERSONA_HE: Record<string, string> = { maverick: "אריאל", skeptic: "דן", strategist: "רונית", ceo: "המנכ״ל" };
const ROLE_HE: Record<string, string> = { opening: "פתיחה", critique: "עימות", verdict: "פסיקה", followup: "שאלות המשך", expert: "מומחה" };
const usd = (v: number | null | undefined) => (typeof v === "number" ? `$${v < 0.01 ? v.toFixed(4) : v.toFixed(3)}` : "—");
const sec = (ms: number | null | undefined) => (typeof ms === "number" ? `${(ms / 1000).toFixed(1)} ש׳` : "—");
const modelLabel = (id: string) => id.split("/").pop() ?? id;
const when = (ms: number) => new Date(ms).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });

function ConsultMonitorPage() {
  const [days, setDays] = useState<number>(7);
  const [data, setData] = useState<ConsultMonitor | null>(null);
  const [error, setError] = useState<{ msg: string; denied: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [acking, setAcking] = useState<string | null>(null);

  const load = useCallback(async (d: number) => {
    setLoading(true);
    try { setData(await consultMonitor(d)); setError(null); }
    catch (e) {
      const st = e instanceof ApiError ? e.status : undefined;
      setError({ msg: e instanceof ApiError ? e.message : "טעינת הניטור נכשלה", denied: st === 401 || st === 403 });
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(days); }, [days, load]);

  const ackRef = useRef(false); // synchronous: several taps in the same frame send one request
  const ack = async (key: string) => {
    if (ackRef.current) return;
    ackRef.current = true; setAcking(key);
    try { await consultAckAlert(key); toast.success("ההתראה סומנה כטופלה"); await load(days); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : "הסימון נכשל"); }
    finally { ackRef.current = false; setAcking(null); }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="ניטור חדר ההתייעצות" actions={
        <button type="button" onClick={() => void load(days)} disabled={loading} aria-label="רענן" className="grid size-11 place-items-center rounded-lg hover:bg-accent disabled:opacity-50">
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
        </button>} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
          <div className="flex items-center gap-2">
            <Link to="/war-room" className="flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="size-4" /> לחדר ההתייעצות</Link>
            <div className="mr-auto flex gap-1" role="radiogroup" aria-label="תקופה">
              {PERIODS.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={days === p} onClick={() => setDays(p)}
                  className={cn("min-h-9 rounded-full border px-3 text-sm", days === p ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent")}>
                  {p === 1 ? "היום" : `${p} ימים`}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className={cn("flex items-start gap-2 rounded-xl border p-4 text-sm", error.denied ? "border-amber-500/40 bg-amber-500/10" : "border-rose-500/40 bg-rose-500/10")} role="alert">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <div><b>{error.denied ? "מסך הניטור זמין למנהל בלבד." : "לא ניתן לטעון את הניטור."}</b> <span className="text-muted-foreground">{error.msg}</span></div>
            </div>
          )}
          {loading && !data && !error && <div className="flex justify-center p-8"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="טוען" /></div>}

          {data && !error && <>
            <Alerts data={data} onAck={ack} acking={acking} />
            <Totals data={data} />
            <DaysChart data={data} />
            <GroupTable title="לפי מודל" rows={data.byModel} label={modelLabel} />
            <GroupTable title="לפי דמות" rows={data.byPersona} label={(k) => PERSONA_HE[k] ?? k} />
            <GroupTable title="לפי תפקיד" rows={data.byRole} label={(k) => ROLE_HE[k] ?? k} />
            <Debates data={data} />
            <p className="text-xs text-muted-foreground">
              נתונים מספריים בלבד מתוך יומן הקריאות. תוכן הדיונים אינו נשמר ואינו מוצג כאן. סף התראה יומי: {usd(data.thresholds.dailySpendUsd)} · עד {data.thresholds.maxPushPerDay} התראות ביום · כל התראה נשלחת פעם אחת כשהיא נפתחת.
            </p>
          </>}
        </div>
      </div>
    </div>
  );
}

function Alerts({ data, onAck, acking }: { data: ConsultMonitor; onAck: (k: string) => void; acking: string | null }) {
  const open = data.alerts.filter((a) => a.state === "open"), closed = data.alerts.filter((a) => a.state === "closed").slice(0, 5);
  return (
    <section className="flex flex-col gap-2" aria-label="התראות">
      <h2 className="flex items-center gap-2 font-bold">התראות {open.length > 0 && <span className="rounded-full bg-rose-500 px-2 text-xs text-white">{open.length}</span>}</h2>
      {open.length === 0 && <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-emerald-600" /> אין התראות פתוחות</div>}
      {open.map((a) => (
        <div key={a.key} className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-600" />
          <div className="min-w-0 flex-1">
            <div className="font-bold">{a.title}</div>
            <div className="text-muted-foreground">{a.text}</div>
            <div className="text-xs text-muted-foreground">מאז {when(a.firstAt)}{a.count > 1 ? ` · חזרה ${a.count} פעמים` : ""}{a.notifiedAt ? " · נשלחה התראה" : ""}</div>
          </div>
          <button type="button" onClick={() => onAck(a.key)} disabled={!!acking} className="min-h-9 shrink-0 rounded-lg border border-border px-3 text-xs hover:bg-accent disabled:opacity-50">
            {acking === a.key ? <Loader2 className="size-3.5 animate-spin" /> : "סמן כטופל"}
          </button>
        </div>
      ))}
      {closed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">התראות שנסגרו ({closed.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {closed.map((a) => <li key={a.key} className="text-xs text-muted-foreground">{a.title}: {a.text} · {when(a.lastAt)}{a.ackedAt ? " · סומנה כטופלה" : " · נסגרה מעצמה"}</li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

function Totals({ data }: { data: ConsultMonitor }) {
  const t = data.totals, th = data.thresholds;
  const tiles: { label: string; value: string; warn?: boolean }[] = [
    { label: "עלות בתקופה", value: usd(t.costUsd) },
    { label: "היום", value: `${usd(t.todayUsd)} / ${usd(th.dailySpendUsd)}`, warn: t.todayUsd >= th.dailySpendUsd },
    { label: "דיונים", value: String(t.debates) },
    { label: "תשובות", value: String(t.replies) },
    { label: "שגיאות", value: String(t.failed), warn: t.failed > 0 },
    { label: "קטועות", value: String(t.truncated), warn: t.truncated > 0 },
    { label: "חסימות תקציב", value: String(t.budgetRefusals) },
    { label: "חריגות תקציב", value: String(t.overBudgetDebates + t.overWorst), warn: t.overBudgetDebates + t.overWorst > 0 },
  ];
  return (
    <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="סיכום">
      {tiles.map((x) => (
        <div key={x.label} className={cn("rounded-xl border bg-card p-3", x.warn ? "border-rose-500/50" : "border-border")}>
          <div className="text-xs text-muted-foreground">{x.label}</div>
          <div className={cn("text-lg font-bold tabular-nums", x.warn && "text-rose-600")} dir="ltr">{x.value}</div>
        </div>
      ))}
    </section>
  );
}

function DaysChart({ data }: { data: ConsultMonitor }) {
  const max = Math.max(...data.byDay.map((d) => d.costUsd), 1e-9);
  if (data.byDay.length < 2) return null;
  return (
    <section className="flex flex-col gap-2" aria-label="עלות לפי יום">
      <h2 className="font-bold">עלות לפי יום</h2>
      <div className="flex h-28 items-end gap-1 rounded-xl border border-border bg-card p-3" dir="ltr">
        {data.byDay.map((d) => (
          <div key={d.day} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.day}: ${usd(d.costUsd)} · ${d.replies} תשובות${d.failed ? ` · ${d.failed} שגיאות` : ""}`}>
            <div className={cn("w-full rounded-t", d.failed ? "bg-rose-500" : "bg-primary")} style={{ height: `${Math.max(d.costUsd > 0 ? 4 : 0, (d.costUsd / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground" dir="ltr"><span>{data.byDay[0]?.day}</span><span>{data.byDay.at(-1)?.day}</span></div>
    </section>
  );
}

function GroupTable({ title, rows, label }: { title: string; rows: ConsultMonGroup[]; label: (k: string) => string }) {
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="font-bold">{title}</h2>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr><th className="p-2 text-right">שם</th><th className="p-2">תשובות</th><th className="p-2">שגיאות</th><th className="p-2">קטועות</th><th className="p-2">עלות</th><th className="p-2">ממוצע</th><th className="p-2">מילה ראשונה</th><th className="p-2">תשובה מלאה</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-border text-center tabular-nums">
                <td className="p-2 text-right font-medium">{label(r.key)}</td>
                <td className="p-2">{r.replies}</td>
                <td className={cn("p-2", r.failed > 0 && "font-bold text-rose-600")}>{r.failed}</td>
                <td className={cn("p-2", r.truncated > 0 && "font-bold text-rose-600")}>{r.truncated}</td>
                <td className="p-2" dir="ltr">{usd(r.costUsd)}</td>
                <td className="p-2" dir="ltr">{usd(r.avgCostUsd)}</td>
                <td className="p-2">{sec(r.ttftP50)}<span className="text-xs text-muted-foreground"> / {sec(r.ttftP90)}</span></td>
                <td className="p-2">{sec(r.totalP50)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">זמנים: חציון / אחוזון 90. הממוצע כולל רק תשובות תקינות; העלות כוללת גם קריאות שנכשלו, כי הן מחויבות.</p>
    </section>
  );
}

function Debates({ data }: { data: ConsultMonitor }) {
  if (!data.debates.length) return <p className="text-sm text-muted-foreground">אין דיונים בתקופה.</p>;
  return (
    <section className="flex flex-col gap-2" aria-label="דיונים">
      <h2 className="font-bold">דיונים</h2>
      {data.debates.map((d) => (
        <div key={d.id} className="rounded-xl border border-border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono text-xs text-muted-foreground" dir="ltr">{d.id}</span>
            <span className="text-xs text-muted-foreground">{when(d.createdAt)}</span>
            <span className="mr-auto tabular-nums" dir="ltr">{usd(d.spentUsd)} / {usd(d.budgetUsd)}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-label={`נוצל ${d.usedPct ?? 0}% מהתקציב`}>
            <div className={cn("h-full", (d.usedPct ?? 0) >= 80 ? "bg-rose-500" : "bg-primary")} style={{ width: `${Math.min(100, d.usedPct ?? 0)}%` }} />
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span>{d.replies} תשובות</span>
            {d.failed > 0 && <span className="text-rose-600">{d.failed} שגיאות</span>}
            {d.truncated > 0 && <span className="text-rose-600">{d.truncated} קטועות</span>}
            {d.refusals > 0 && <span>{d.refusals} חסימות תקציב</span>}
            {d.overBudget && <span className="font-bold text-rose-600">חריגה מהתקציב</span>}
          </div>
        </div>
      ))}
    </section>
  );
}
