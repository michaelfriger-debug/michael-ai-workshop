import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  cancelEditJob, createEditJob, EDIT_FINAL, EDIT_SPEEDS, EDIT_STATUS_LABEL, EDIT_UPLOAD_TYPES, editContentType, editFileUrl,
  getEditInfo, getEditJob, getEditSources, uploadEditVideo,
  type EditFormat, type EditJob, type EditLimits, type EditSources, type EditSource, type EditTransitionType,
} from "@/lib/videoEdit";
import { isMockMode } from "@/lib/api";

interface ClipItem { uid: string; source: EditSource; label: string; duration: number; start: number; end: number; speed: number }

const r1 = (x: number) => Math.round(x * 10) / 10;
const sec = (x: number) => `${r1(x)} שנ׳`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : "הבקשה נכשלה");
const newKey = () => `edit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const fmtTime = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
};
const pollMs = () => (isMockMode() ? 1_000 : 3_000);

function JobCard({ job, onCancel, busy }: { job: EditJob; onCancel: () => void; busy: boolean }) {
  const play = editFileUrl(job);
  const download = editFileUrl(job, true);
  return <li className="space-y-2 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium">{EDIT_STATUS_LABEL[job.status]}</span>
      <span className="text-xs text-muted-foreground">{fmtTime(job.created_at)}</span>
    </div>
    <p className="text-sm">{job.clips} קטעים · {sec(job.output_seconds)} · {job.format.toUpperCase()}{job.transition.type === "fade" ? ` · מעבר ${job.transition.duration} שנ׳` : ""}</p>
    {job.status === "failed" && job.error && <p role="alert" className="text-sm text-destructive">העריכה נכשלה. אפשר לנסות שוב. ({job.error})</p>}
    {job.status === "completed" && <div className="space-y-2">
      {job.format === "mp4" && play && <video controls playsInline preload="metadata" src={play} className="w-full rounded-md bg-black" aria-label="הסרטון הערוך" />}
      {job.format === "gif" && (isMockMode() ? <p className="text-sm text-muted-foreground">בהדגמה אין תצוגת GIF.</p> : play && <img src={play} alt="ה-GIF שנוצר" className="max-w-full rounded-md" />)}
      {download && <a href={download} download className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline">הורדת {job.format.toUpperCase()}</a>}
    </div>}
    {job.status === "queued" && <Button variant="outline" className="min-h-11" disabled={busy} onClick={onCancel}>ביטול</Button>}
  </li>;
}

export function VideoEditor() {
  const [limits, setLimits] = useState<EditLimits | null>(null);
  const [sources, setSources] = useState<EditSources>({ uploads: [], studio_clips: [] });
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [transition, setTransition] = useState<EditTransitionType>("none");
  const [tSeconds, setTSeconds] = useState(1);
  const [format, setFormat] = useState<EditFormat>("mp4");
  const [jobs, setJobs] = useState<EditJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const [info, src] = await Promise.all([getEditInfo(), getEditSources()]);
      setLimits(info.limits); setJobs(info.jobs); setSources(src); setLoadError(null);
    } catch (e) { setLoadError(errorText(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  // poll unfinished jobs; the server keeps working even when this page is closed
  const running = useMemo(() => jobs.filter((j) => !EDIT_FINAL.has(j.status)).map((j) => j.id), [jobs]);
  useEffect(() => {
    if (!running.length) return;
    const t = setInterval(() => {
      void Promise.all(running.map((id) => getEditJob(id).catch(() => null))).then((fresh) => {
        setJobs((cur) => cur.map((j) => fresh.find((f) => f?.id === j.id) ?? j));
      });
    }, pollMs());
    return () => clearInterval(t);
  }, [running]);

  const maxClips = limits?.max_clips ?? 12;
  const eff = (c: ClipItem) => (c.end - c.start) / c.speed;
  const total = Math.max(0, clips.reduce((s, c) => s + eff(c), 0) - (transition === "fade" ? tSeconds * Math.max(0, clips.length - 1) : 0));
  const problems: string[] = [];
  if (limits && total > limits.max_total_seconds) problems.push(`התוצאה ארוכה מדי (מקסימום ${limits.max_total_seconds} שניות).`);
  if (limits && format === "gif" && total > limits.max_gif_seconds) problems.push(`GIF יכול להיות עד ${limits.max_gif_seconds} שניות.`);
  if (transition === "fade" && clips.length > 1 && clips.some((c) => eff(c) < tSeconds * 2)) problems.push("יש קטע קצר מדי למעבר שבחרת.");
  if (clips.some((c) => c.end - c.start < 0.2)) problems.push("כל קטע חייב להיות באורך 0.2 שניות לפחות.");

  const addClip = (source: EditSource, label: string, duration: number) => {
    if (clips.length >= maxClips) { toast.error(`אפשר עד ${maxClips} קטעים.`); return; }
    setClips((cur) => [...cur, { uid: newKey(), source, label, duration, start: 0, end: r1(duration), speed: 1 }]);
  };
  const patch = (uid: string, p: Partial<ClipItem>) => setClips((cur) => cur.map((c) => (c.uid === uid ? { ...c, ...p } : c)));
  const move = (i: number, d: -1 | 1) => setClips((cur) => {
    const j = i + d; if (j < 0 || j >= cur.length) return cur;
    const next = [...cur]; [next[i], next[j]] = [next[j]!, next[i]!]; return next;
  });
  const remove = (uid: string) => setClips((cur) => cur.filter((c) => c.uid !== uid));

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!EDIT_UPLOAD_TYPES.includes(editContentType(file))) { toast.error("אפשר להעלות MP4, MOV או WEBM."); return; }
    if (limits && file.size > limits.max_upload_bytes) { toast.error("הקובץ גדול מדי."); return; }
    setProgress(0);
    try {
      const u = await uploadEditVideo(file, setProgress);
      setSources((s) => ({ ...s, uploads: [u, ...s.uploads] }));
      addClip({ upload_id: u.upload_id }, u.name, u.duration_seconds);
      toast.success("הסרטון הועלה והתווסף לציר.");
    } catch (e) { toast.error(errorText(e)); } finally { setProgress(null); if (fileRef.current) fileRef.current.value = ""; }
  };

  const request = () => ({
    clips: clips.map((c) => ({ source: c.source, start: c.start, end: c.end, speed: c.speed })),
    transition: transition === "none" ? { type: "none" as const } : { type: "fade" as const, duration: tSeconds },
    output: { format },
  });
  const exportIt = async () => {
    if (busy || !clips.length || problems.length) return;
    setBusy(true);
    try {
      const body = request();
      const sig = JSON.stringify(body);
      // the same unchanged request keeps its key, so a double tap can never create a second job
      if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
      const job = await createEditJob({ ...body, idempotency_key: keyRef.current.key });
      setJobs((cur) => [job, ...cur.filter((j) => j.id !== job.id)]);
      toast.success("העריכה התחילה. אפשר לסגור את הדף, היא תמשיך בשרת.");
    } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
  };
  const cancel = async (id: string) => {
    setBusy(true);
    try { const j = await cancelEditJob(id); setJobs((cur) => cur.map((x) => (x.id === id ? j : x))); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
  };

  const numInput = "min-h-11 w-24 rounded-md border border-input bg-background px-3 text-base";
  return <section className="mx-auto grid max-w-6xl gap-4 p-4 md:p-6 lg:grid-cols-2" dir="rtl" aria-label="עריכת וידאו">
    <div className="min-w-0 space-y-4">
      <div className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">מקורות</h2>
        <p className="mt-1 text-sm text-muted-foreground">העריכה מתבצעת בשרת ואינה כרוכה בעלות.</p>
        <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" className="sr-only" id="edit-file" aria-label="העלאת סרטון" onChange={(e) => void onFile(e.target.files?.[0])} />
        <Button className="mt-3 min-h-11" variant="outline" disabled={progress !== null} onClick={() => fileRef.current?.click()}>
          {progress !== null ? <Loader2 className="animate-spin" /> : <Upload />}
          {progress !== null ? `מעלה… ${Math.round(progress * 100)}%` : "העלה סרטון"}
        </Button>
        {loading && <p role="status" className="mt-3 text-sm text-muted-foreground">טוען…</p>}
        {loadError && <p role="alert" className="mt-3 text-sm text-destructive">{loadError}</p>}
        {(sources.uploads.length > 0 || sources.studio_clips.length > 0) && <ul className="mt-3 space-y-2">
          {sources.uploads.map((u) => <li key={u.upload_id} className="flex items-center justify-between gap-2 rounded-md border border-border p-2">
            <span className="min-w-0 text-sm"><span className="block truncate font-medium">{u.name}</span><span className="text-xs text-muted-foreground">{sec(u.duration_seconds)} · {u.width}×{u.height}</span></span>
            <Button size="sm" variant="outline" className="min-h-11 shrink-0" onClick={() => addClip({ upload_id: u.upload_id }, u.name, u.duration_seconds)}><Plus />לציר</Button>
          </li>)}
          {sources.studio_clips.map((s) => <li key={s.job_id} className="flex items-center justify-between gap-2 rounded-md border border-border p-2">
            <span className="min-w-0 text-sm"><span className="block truncate font-medium">{s.prompt || "קליפ מהסטודיו"}</span><span className="text-xs text-muted-foreground">קליפ מהסטודיו · {sec(s.seconds)}</span></span>
            <Button size="sm" variant="outline" className="min-h-11 shrink-0" onClick={() => addClip({ job_id: s.job_id }, s.prompt || "קליפ מהסטודיו", s.seconds)}><Plus />לציר</Button>
          </li>)}
        </ul>}
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">ציר הקטעים</h2>
        {!clips.length && <p className="mt-2 text-sm text-muted-foreground">העלה סרטון או הוסף קטע מהרשימה כדי להתחיל.</p>}
        <ol className="mt-3 space-y-3">
          {clips.map((c, i) => <li key={c.uid} className="space-y-3 rounded-md border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-medium">{i + 1}. {c.label}</span>
              <span className="flex shrink-0 gap-1">
                <Button size="icon" variant="ghost" className="min-h-11 min-w-11" aria-label="הזז למעלה" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                <Button size="icon" variant="ghost" className="min-h-11 min-w-11" aria-label="הזז למטה" disabled={i === clips.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                <Button size="icon" variant="ghost" className="min-h-11 min-w-11" aria-label="הסר קטע" onClick={() => remove(c.uid)}><Trash2 /></Button>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">התחלה
                <input type="number" inputMode="decimal" min={0} max={r1(c.duration)} step={0.1} value={c.start} className={numInput} aria-label={`התחלה של קטע ${i + 1} בשניות`}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch(c.uid, { start: Math.min(Math.max(0, v), c.duration) }); }} />
              </label>
              <label className="flex items-center gap-2">סוף
                <input type="number" inputMode="decimal" min={0} max={r1(c.duration)} step={0.1} value={c.end} className={numInput} aria-label={`סוף של קטע ${i + 1} בשניות`}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch(c.uid, { end: Math.min(Math.max(0, v), c.duration) }); }} />
              </label>
              <label className="flex items-center gap-2">מהירות
                <select value={c.speed} onChange={(e) => patch(c.uid, { speed: Number(e.target.value) })} className="min-h-11 rounded-md border border-input bg-background px-3 text-base" aria-label={`מהירות קטע ${i + 1}`}>
                  {EDIT_SPEEDS.map((s) => <option key={s} value={s}>{s}x</option>)}
                </select>
              </label>
            </div>
            <input type="range" min={0} max={c.duration} step={0.1} value={c.start} className="w-full accent-primary" aria-label={`סרגל התחלה של קטע ${i + 1}`}
              onChange={(e) => patch(c.uid, { start: Math.min(Number(e.target.value), Math.max(0, c.end - 0.2)) })} />
            <p className="text-xs text-muted-foreground">אורך המקור {sec(c.duration)} · בתוצאה {sec(Math.max(0, eff(c)))}</p>
          </li>)}
        </ol>
      </div>
    </div>

    <div className="min-w-0 space-y-4">
      <div className="h-fit rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">הגדרות ייצוא</h2>
        <fieldset className="mt-3">
          <legend className="mb-2 text-sm font-medium">מעבר בין קטעים</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="סוג מעבר">
            {([["none", "ללא"], ["fade", "Crossfade"]] as const).map(([id, label]) => <Button key={id} variant="outline" aria-pressed={transition === id} className={cn("min-h-11", transition === id && "border-primary bg-accent")} onClick={() => setTransition(id)}>{label}</Button>)}
          </div>
          {transition === "fade" && <label className="mt-3 flex flex-wrap items-center gap-3 text-sm">משך המעבר
            <select value={tSeconds} onChange={(e) => setTSeconds(Number(e.target.value))} className="min-h-11 rounded-md border border-input bg-background px-3 text-base">
              {[0.5, 1, 1.5, 2].map((s) => <option key={s} value={s}>{s} שנ׳</option>)}
            </select>
          </label>}
        </fieldset>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-medium">פורמט</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="פורמט ייצוא">
            {([["mp4", "MP4 וידאו"], ["gif", "GIF"]] as const).map(([id, label]) => <Button key={id} variant="outline" aria-pressed={format === id} className={cn("min-h-11", format === id && "border-primary bg-accent")} onClick={() => setFormat(id)}>{label}</Button>)}
          </div>
          {format === "gif" && <p className="mt-2 text-xs text-muted-foreground">GIF ללא קול, עד {limits?.max_gif_seconds ?? 15} שניות.</p>}
        </fieldset>
        <p className="mt-4 text-sm">אורך התוצאה: <strong>{sec(total)}</strong> · {clips.length} קטעים</p>
        {problems.map((p) => <p key={p} role="alert" className="mt-1 text-sm text-destructive">{p}</p>)}
        <Button className="mt-4 min-h-11 w-full" disabled={busy || !clips.length || problems.length > 0} onClick={() => void exportIt()}>
          {busy && <Loader2 className="animate-spin" />}ייצא
        </Button>
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">העריכות שלי</h2>
        {!jobs.length && <p className="mt-2 text-sm text-muted-foreground">עוד אין עריכות.</p>}
        <ul className="mt-3 space-y-3">{jobs.map((j) => <JobCard key={j.id} job={j} busy={busy} onCancel={() => void cancel(j.id)} />)}</ul>
      </div>
    </div>
  </section>;
}
