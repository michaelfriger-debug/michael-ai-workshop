import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Clock, Download, ImagePlus, Loader2, X } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import {
  ACCEPTED_TYPES, RELOAD_CODES, STATUS_HE, TERMINAL, defaultResolution, errorMessage, estimatePrice, fitImage,
  isI2V, readStudio, resolutionsFor, usd, type I2VModel, type I2VStudio,
} from "@/lib/animate";
import {
  AnimateError, cancelAnimate, confirmAnimate, getAnimateCatalog, getAnimateJob, isMockMode, listAnimateJobs, quoteAnimate,
  uploadAnimateImage, type I2VJob,
} from "@/lib/animateApi";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/animate")({
  head: () => ({
    meta: [
      { title: "תמונה לסרטון · Michael AI" },
      { name: "description", content: "הפיכת תמונה לסרטון קצר עם תיאור של מה שקורה בו." },
      { property: "og:title", content: "תמונה לסרטון · Michael AI" },
      { property: "og:description", content: "הפיכת תמונה לסרטון קצר." },
    ],
  }),
  component: AnimatePage,
});

const LAST_KEY = "animate_last_job";
type Screen = "create" | "progress" | "done";
const chip = (on: boolean) => cn("min-h-11 rounded-full border px-4 text-sm font-medium", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-accent");

function AnimatePage() {
  const [catalog, setCatalog] = useState<{ studio: I2VStudio; model: I2VModel } | null | undefined>(undefined);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(0);
  const [resolution, setResolution] = useState("");
  const [aspect, setAspect] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<I2VJob | null>(null);
  const [sheetMsg, setSheetMsg] = useState<string | null>(null);
  const [overCap, setOverCap] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [screen, setScreen] = useState<Screen>("create");
  const [job, setJob] = useState<I2VJob | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const uploadRef = useRef<{ file: File; id: string } | null>(null);
  const keyRef = useRef<string>("");
  const [demo, setDemo] = useState(false);
  useEffect(() => { setDemo(isMockMode()); }, []);

  const loadCatalog = useCallback(async () => {
    try {
      const c = readStudio(await getAnimateCatalog());
      setCatalog(c);
      if (c) {
        const d = c.studio.defaults;
        setDuration((v) => (c.model.durations.includes(v) ? v : d.duration_seconds && c.model.durations.includes(d.duration_seconds) ? d.duration_seconds : c.model.durations[0] ?? 0));
        setResolution((v) => (resolutionsFor(c.model).includes(v) ? v : defaultResolution(c.model) ?? ""));
        setAspect((v) => (c.model.aspect_ratios.includes(v) ? v : d.aspect_ratio && c.model.aspect_ratios.includes(d.aspect_ratio) ? d.aspect_ratio : c.model.aspect_ratios[0] ?? ""));
      }
    } catch { setCatalog(null); }
  }, []);
  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  // New idempotency key only when the user changes something.
  useEffect(() => { keyRef.current = crypto.randomUUID(); }, [file, prompt, duration, resolution, aspect]);

  // Resume last job after re-entry.
  useEffect(() => {
    const id = localStorage.getItem(LAST_KEY);
    if (!id) return;
    getAnimateJob(id).then((j) => {
      if (j.status === "processing" || j.status === "pending" || j.status === "in_progress") { setJob(j); setScreen("progress"); }
    }).catch(() => {});
  }, []);

  const price = catalog && resolution ? estimatePrice(catalog.model, duration, resolution) : null;

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (!ACCEPTED_TYPES.includes(f.type)) { setFormError("רק JPG או PNG"); return; }
    setFormError(null); setFile(f);
    setPreview((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(f); });
  };

  const showError = (e: unknown) => {
    if (e instanceof AnimateError) {
      const b = e.body;
      const msg = errorMessage(e.code, e.status, { estimated: b["estimated_cost"] as number, cap: b["cap"] as number });
      if (e.code && RELOAD_CODES.includes(e.code)) void loadCatalog();
      return msg;
    }
    if (e instanceof Error && e.message === "too_large") return "התמונה גדולה מדי";
    return "הבקשה נכשלה. נסה שוב.";
  };

  const create = async () => {
    if (!catalog) return;
    // Paid creation is off on the server: show the local estimate only, never upload or quote.
    if (!catalog.studio.enabled) { setFormError(`מחיר משוער: ${price != null ? usd(price) : "לא ניתן לחישוב"}`); return; }
    if (!file) { setFormError("העלה תמונה קודם"); return; }
    if (!prompt.trim()) { setFormError("כתוב מה יקרה בסרטון"); return; }
    setFormError(null); setBusy(true);
    try {
      let uploadId = uploadRef.current?.file === file ? uploadRef.current.id : null;
      if (!uploadId) {
        const blob = await fitImage(file, catalog.studio.max_image_bytes);
        uploadId = await uploadAnimateImage(blob, blob.type || file.type);
        uploadRef.current = { file, id: uploadId };
      }
      const q = await quoteAnimate({
        mode: "image_to_video", model: catalog.model.id, prompt: prompt.trim(), duration_seconds: duration,
        resolution, aspect_ratio: aspect, visual_image: { upload_id: uploadId }, idempotency_key: keyRef.current,
      }, price);
      setSheetMsg(null); setOverCap(false); setQuote(q);
    } catch (e) { setFormError(showError(e)); }
    finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!quote || confirming) return;
    setConfirming(true);
    try {
      const j = await confirmAnimate(quote.id, quote.usage?.estimated_cost ?? 0);
      localStorage.setItem(LAST_KEY, j.id || quote.id);
      setQuote(null); setJob({ ...j, id: j.id || quote.id }); setScreen("progress");
    } catch (e) {
      if (e instanceof AnimateError && e.code === "price_changed") {
        const est = e.body["estimated_cost"] as number | undefined;
        setQuote((q) => q && { ...q, usage: { ...q.usage, estimated_cost: est ?? q.usage?.estimated_cost } });
        const oc = e.body["over_cap"] === true;
        setOverCap(oc); setSheetMsg(oc ? "מעל התקרה" : "המחיר השתנה – אשר שוב");
      } else if (e instanceof AnimateError && e.code === "quote_expired") {
        setQuote(null); setFormError("הצעת המחיר פגה");
      } else {
        const m = showError(e);
        if (e instanceof AnimateError && e.code && RELOAD_CODES.includes(e.code)) { setQuote(null); setFormError(m); }
        else setSheetMsg(m);
      }
    } finally { setConfirming(false); }
  };

  const cancel = async () => {
    const q = quote; setQuote(null);
    if (q) { try { await cancelAnimate(q.id); } catch { /* back to screen 1 anyway */ } }
  };

  // Polling every 5s while visible.
  useEffect(() => {
    if (screen !== "progress" || !job) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      if (document.hidden || stopped) return;
      try {
        const j = await getAnimateJob(job.id);
        if (stopped) return;
        setJob(j);
        if (TERMINAL.includes(j.status)) { if (j.status === "completed") setScreen("done"); return; }
      } catch { /* keep polling */ }
      timer = setTimeout(tick, 5000);
    };
    const onVis = () => { clearTimeout(timer); if (!document.hidden) void tick(); };
    timer = setTimeout(tick, 5000);
    document.addEventListener("visibilitychange", onVis);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVis); };
  }, [screen, job?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setScreen("create"); setJob(null); localStorage.removeItem(LAST_KEY); };
  const openJob = (j: I2VJob) => {
    setHistoryOpen(false); setJob(j);
    if (j.status === "completed") setScreen("done");
    else if (TERMINAL.includes(j.status) || j.status === "quoted") { setScreen("progress"); }
    else { localStorage.setItem(LAST_KEY, j.id); setScreen("progress"); }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="תמונה לסרטון" actions={
        <button aria-label="היסטוריה" onClick={() => setHistoryOpen(true)} className="grid size-11 place-items-center rounded-lg hover:bg-accent"><Clock className="size-5" /></button>
      } />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {demo && <div role="status" className="sticky top-0 z-10 bg-yellow-300 px-4 py-2 text-center text-sm font-bold text-yellow-950">מצב הדגמה – נתונים לא אמיתיים</div>}
        <div className="mx-auto w-full max-w-[480px] space-y-4 p-4">
          {screen === "create" && (catalog === undefined ? (
            <div className="grid place-items-center py-16"><Loader2 className="size-6 animate-spin" /></div>
          ) : (
            <>
              {catalog === null && <p className="rounded-lg border border-border bg-muted p-3 text-sm">השירות עדיין לא זמין</p>}
              {catalog && !catalog.studio.enabled && (
                <p role="status" className="rounded-lg border border-amber-400 bg-amber-100 p-3 text-sm font-medium text-amber-900 dark:border-amber-500/60 dark:bg-amber-900/40 dark:text-amber-100">
                  יצירה בתשלום כבויה כרגע בשרת – אפשר לבחור הגדרות ולראות מחיר, אך לא ליצור
                </p>
              )}
              <label className="block cursor-pointer">
                <input type="file" accept="image/jpeg,image/png" className="sr-only" aria-label="העלה תמונה" onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
                {preview ? (
                  <div className="relative overflow-hidden rounded-xl border border-border">
                    <img src={preview} alt="התמונה שנבחרה" className="h-[200px] w-full object-contain bg-muted" />
                    <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-background/85 px-3 py-1 text-xs">הקש להחלפה</span>
                  </div>
                ) : (
                  <div className="flex h-[200px] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border text-muted-foreground">
                    <ImagePlus className="size-8" /><span className="font-medium text-foreground">העלה תמונה</span><span className="text-xs">JPG או PNG</span>
                  </div>
                )}
              </label>
              <div className="space-y-1">
                <label htmlFor="i2v-prompt" className="text-sm font-medium">מה יקרה בסרטון?</label>
                <textarea id="i2v-prompt" value={prompt} maxLength={1200} rows={4} onChange={(e) => setPrompt(e.target.value)}
                  placeholder="היא מסובבת את הראש ומחייכת, רוח קלה בשיער"
                  className="w-full rounded-lg border border-input bg-background p-3 text-base outline-hidden focus:ring-2 focus:ring-ring" />
                <div className="text-end text-xs text-muted-foreground">{prompt.length}/1200</div>
              </div>
              {catalog && (
                <>
                  <div className="space-y-2">
                    <div className="text-sm font-medium">משך</div>
                    <div className="flex flex-wrap gap-2">{catalog.model.durations.map((d) => (
                      <button key={d} type="button" aria-pressed={duration === d} onClick={() => setDuration(d)} className={chip(duration === d)}>{d} שנ׳</button>
                    ))}</div>
                  </div>
                  <div className="rounded-xl border border-border">
                    <button type="button" aria-expanded={advanced} onClick={() => setAdvanced((v) => !v)} className="flex min-h-11 w-full items-center justify-between px-3 text-sm">
                      <span>הגדרות מתקדמות · {resolution} · {aspect}</span><ChevronDown className={cn("size-4 transition", advanced && "rotate-180")} />
                    </button>
                    {advanced && (
                      <div className="space-y-3 border-t border-border p-3">
                        <div className="space-y-2"><div className="text-sm">רזולוציה</div>
                          <div className="flex flex-wrap gap-2">{resolutionsFor(catalog.model).map((r) => <button key={r} type="button" aria-pressed={resolution === r} onClick={() => setResolution(r)} className={chip(resolution === r)}>{r}</button>)}</div></div>
                        <div className="space-y-2"><div className="text-sm">יחס מסך</div>
                          <div className="flex flex-wrap gap-2">{catalog.model.aspect_ratios.map((a) => <button key={a} type="button" aria-pressed={aspect === a} onClick={() => setAspect(a)} className={chip(aspect === a)}>{a}</button>)}</div></div>
                      </div>
                    )}
                  </div>
                </>
              )}
              {formError && <p role="alert" className="text-sm font-medium text-destructive">{formError}</p>}
              <button type="button" onClick={create} disabled={!catalog || busy}
                className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary font-bold text-primary-foreground disabled:opacity-50">
                {busy && <Loader2 className="size-4 animate-spin" />}
                {catalog && !catalog.studio.enabled ? "צפייה במחיר בלבד" : <>צור סרטון{price != null && ` · כ-${usd(price)}`}</>}
              </button>
              {catalog && <p className="text-center text-xs text-muted-foreground">{catalog.model.name} · ללא שמע · מחיר משוער, החיוב בפועל יוצג בסיום</p>}
            </>
          ))}

          {screen === "progress" && job && <Progress job={job} preview={preview ?? job.thumbnail_url} onReset={reset} />}
          {screen === "done" && job && <Done job={job} onReset={reset} />}
        </div>
      </div>

      {quote && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={cancel}>
          <div role="dialog" aria-label="אישור יצירה" onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[480px] space-y-3 rounded-t-2xl bg-background p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="font-bold">{catalog?.model.name}</div>
            <div className="text-sm text-muted-foreground">{quote.video?.duration_seconds ?? duration} שנ׳ · {quote.video?.resolution ?? resolution} · {quote.video?.aspect_ratio ?? aspect}</div>
            <div><div className="text-sm">מחיר משוער</div><div className="text-3xl font-bold">{usd(quote.usage?.estimated_cost ?? 0)}</div></div>
            {quote.usage?.cap != null && <p className="text-xs text-muted-foreground">תקרה לסרטון: {usd(quote.usage.cap)}. החיוב בפועל יוצג בסיום.</p>}
            {sheetMsg && <p role="alert" className="text-sm font-medium text-destructive">{sheetMsg}</p>}
            {!overCap && (
              <button type="button" onClick={confirm} disabled={confirming} className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary font-bold text-primary-foreground disabled:opacity-50">
                {confirming && <Loader2 className="size-4 animate-spin" />}אשר וצור
              </button>
            )}
            <button type="button" onClick={cancel} className="min-h-11 w-full rounded-xl border border-border">ביטול</button>
          </div>
        </div>
      )}

      {historyOpen && <History onClose={() => setHistoryOpen(false)} onOpen={openJob} />}
    </div>
  );
}

function Progress({ job, preview, onReset }: { job: I2VJob; preview?: string | null | undefined; onReset: () => void }) {
  const s = job.status;
  if (s === "failed" || s === "uncertain" || s === "cancelled" || s === "quote_expired") {
    const msg = s === "uncertain" ? "לא התקבלה תשובה מהספק. הבקשה לא נשלחה שוב. בדוק בהיסטוריה לפני ניסיון חדש."
      : s === "failed" ? "היצירה נכשלה" : s === "cancelled" ? "הסרטון בוטל" : "הצעת המחיר פגה";
    return (
      <div className="space-y-4">
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">{msg}</p>
        <button type="button" onClick={onReset} className="h-[52px] w-full rounded-xl bg-primary font-bold text-primary-foreground">נסה עם הגדרות אחרות</button>
      </div>
    );
  }
  const p = typeof job.progress === "number" ? job.progress : null;
  return (
    <div className="space-y-4">
      {preview && <img src={preview} alt="" className="max-h-[260px] w-full rounded-xl object-contain bg-muted" />}
      <div className="font-bold">יוצר את הסרטון…</div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p ?? undefined}>
        <div className={cn("h-full bg-primary transition-all", p == null && "w-1/3 animate-pulse")} style={p != null ? { width: `${p}%` } : undefined} />
      </div>
      <p className="text-sm text-muted-foreground">אפשר לסגור את האפליקציה. תקבל התראה כשהסרטון מוכן.</p>
    </div>
  );
}

function Done({ job, onReset }: { job: I2VJob; onReset: () => void }) {
  const ar = (job.video?.aspect_ratio ?? "16:9").replace(":", " / ");
  const cost = job.usage?.actual_cost;
  return (
    <div className="space-y-3">
      <video controls playsInline src={job.file_url} className="w-full rounded-xl bg-black" style={{ aspectRatio: ar }} />
      <div className="text-sm">{job.video?.duration_seconds ?? "?"} שנ׳ · {job.video?.resolution ?? ""}</div>
      <div className="text-sm">עלות בפועל: {cost != null ? usd(cost) : "טרם התקבלה"}</div>
      {job.usage?.over_estimate && <p className="rounded-lg bg-yellow-100 p-2 text-sm text-yellow-900 dark:bg-yellow-900/40 dark:text-yellow-100">החיוב גבוה מההערכה</p>}
      <a href={`${job.file_url}${job.file_url?.includes("?") ? "&" : "?"}download=1`} download className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-primary font-bold text-primary-foreground">
        <Download className="size-4" />הורד סרטון
      </a>
      <div className="grid grid-cols-2 gap-2">
        <Link to="/video" className="grid min-h-11 place-items-center rounded-xl border border-border">ערוך בעורך</Link>
        <button type="button" onClick={onReset} className="min-h-11 rounded-xl border border-border">סרטון חדש</button>
      </div>
    </div>
  );
}

function History({ onClose, onOpen }: { onClose: () => void; onOpen: (j: I2VJob) => void }) {
  const [jobs, setJobs] = useState<I2VJob[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => { listAnimateJobs().then((l) => setJobs(l.filter((j) => isI2V(j.kind)))).catch(() => setErr(true)); }, []);
  const fmt = useMemo(() => new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeStyle: "short" }), []);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={onClose}>
      <div role="dialog" aria-label="היסטוריה" onClick={(e) => e.stopPropagation()}
        className="max-h-[80vh] w-full max-w-[480px] overflow-y-auto rounded-t-2xl bg-background p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <div className="mb-3 flex items-center justify-between"><div className="font-bold">היסטוריה</div>
          <button aria-label="סגור" onClick={onClose} className="grid size-11 place-items-center rounded-lg hover:bg-accent"><X className="size-5" /></button></div>
        {err ? <p className="text-sm">לא ניתן לטעון היסטוריה</p> : jobs === null ? <Loader2 className="mx-auto size-5 animate-spin" /> :
          jobs.length === 0 ? <p className="text-sm text-muted-foreground">אין עדיין סרטונים</p> : (
          <ul className="space-y-2">{jobs.map((j) => {
            const c = j.usage?.actual_cost ?? j.usage?.estimated_cost;
            return (
              <li key={j.id}><button type="button" onClick={() => onOpen(j)} className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-lg border border-border p-2 text-start hover:bg-accent">
                {j.thumbnail_url ? <img src={j.thumbnail_url} alt="" className="size-12 rounded object-cover" /> : <div className="size-12 rounded bg-muted" />}
                <div className="min-w-0"><div className="truncate text-sm">{j.prompt ?? "—"}</div>
                  <div className="text-xs text-muted-foreground">{STATUS_HE[j.status] ?? j.status}{j.created_at ? ` · ${fmt.format(new Date(j.created_at))}` : ""}{c != null ? ` · ${usd(c)}` : ""}</div></div>
              </button></li>
            );
          })}</ul>
        )}
      </div>
    </div>
  );
}
