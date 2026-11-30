import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Loader2, Pause, Play, Plus, Scissors, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  cancelEditJob, createEditJob, EDIT_FINAL, EDIT_SPEEDS, EDIT_STATUS_LABEL, EDIT_TRANSITION_LABEL, EDIT_UPLOAD_TYPES, editContentType, editFileUrl,
  getEditInfo, getEditJob, getEditSources, getTranscript, PIP_POSITION_LABEL, startTranscribe, uploadEditVideo,
  type CaptionStyle, type EditFormat, type EditJob, type EditLimits, type EditSources, type EditSource, type EditTransitionType, type PipPosition, type TranscribeLang,
} from "@/lib/videoEdit";
import { captionsFromSegments, clampEnd, clampStart, effLen, locate, offsets, r1, sourceKey, splitAt, timelineLength, toOutputCaptions, type TCaption, type TClip } from "@/lib/timeline";
import { clearDraft, loadDraft, saveDraft, type DraftPip } from "@/lib/projectDraft";
import { isMockMode } from "@/lib/api";

const sec = (x: number) => `${r1(x)} שנ׳`;
const clock = (x: number) => { const t = Math.max(0, x); return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}.${Math.floor((t * 10) % 10)}`; };
const errorText = (e: unknown) => (e instanceof Error ? e.message : "הבקשה נכשלה");
const newKey = () => `edit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const fmtTime = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
};
const pollMs = () => (isMockMode() ? 1_000 : 3_000);
const HUES = [215, 265, 330, 175, 30, 120];

function JobCard({ job, onCancel, busy }: { job: EditJob; onCancel: () => void; busy: boolean }) {
  const play = editFileUrl(job);
  const download = editFileUrl(job, true);
  return <li className="space-y-2 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium">{EDIT_STATUS_LABEL[job.status]}</span>
      <span className="text-xs text-muted-foreground">{fmtTime(job.created_at)}</span>
    </div>
    <p className="text-sm">{job.clips} קטעים · {sec(job.output_seconds)} · {job.format.toUpperCase()}{job.transition.type !== "none" ? ` · מעבר ${EDIT_TRANSITION_LABEL[job.transition.type] ?? job.transition.type} ${job.transition.duration} שנ׳` : ""}{job.pip ? " · PiP" : ""}</p>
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
  const [clips, setClips] = useState<TClip[]>([]);
  const [selUid, setSelUid] = useState<string | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(40);
  const [transition, setTransition] = useState<EditTransitionType>("none");
  const [tSeconds, setTSeconds] = useState(1);
  const [format, setFormat] = useState<EditFormat>("mp4");
  const [jobs, setJobs] = useState<EditJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [captions, setCaptions] = useState<TCaption[]>([]);
  const [capStyle, setCapStyle] = useState<CaptionStyle>({ size: "medium", position: "bottom", bg: "box" });
  const [lang, setLang] = useState<TranscribeLang>("he");
  const [recognizing, setRecognizing] = useState(false);
  const [pipOn, setPipOn] = useState(false);
  const [pip, setPip] = useState<DraftPip | null>(null);
  const alive = useRef(true);
  const restoredRef = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const urls = useRef(new Map<string, string>());      // local object URLs of files uploaded in this visit
  const pending = useRef<number | null>(null);          // seek to apply when the next source finishes loading
  const clipsRef = useRef<TClip[]>([]); clipsRef.current = clips;

  const reload = useCallback(async () => {
    try {
      const [info, src] = await Promise.all([getEditInfo(), getEditSources()]);
      setLimits(info.limits); setJobs(info.jobs); setSources(src); setLoadError(null);
      if (!restoredRef.current) {
        restoredRef.current = true;
        const draft = loadDraft();
        if (draft) {
          const validKeys = new Set([...src.uploads.map((u) => u.upload_id), ...src.studio_clips.map((j) => j.job_id)]);
          const kept = draft.clips.filter((c) => validKeys.has(sourceKey(c.source)));
          if (!kept.length) { clearDraft(); }
          else {
            setClips(kept); setCapStyle(draft.capStyle); setLang(draft.lang); setTransition(draft.transition); setTSeconds(draft.tSeconds); setFormat(draft.format);
            setCaptions(kept.length === draft.clips.length ? draft.captions : []);
            const pipKept = draft.pip && validKeys.has(sourceKey(draft.pip.source)) ? draft.pip : null;
            setPip(pipKept); setPipOn(!!pipKept);
            toast(kept.length === draft.clips.length ? "שוחזרה טיוטת העריכה הקודמת." : "שוחזרה טיוטה, אבל חלק מהקטעים בה פגו.");
          }
        }
      }
    } catch (e) { setLoadError(errorText(e)); } finally { setLoading(false); }
  }, []);

  // autosave the draft locally (not sent anywhere); skipped until the restore above has had its one chance to run
  useEffect(() => {
    if (!restoredRef.current) return;
    const t = setTimeout(() => {
      if (clips.length) saveDraft({ clips, captions, capStyle, lang, transition, tSeconds, format, pip: pipOn ? pip : null });
      else clearDraft();
    }, 400);
    return () => clearTimeout(t);
  }, [clips, captions, capStyle, lang, transition, tSeconds, format, pipOn, pip]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { const m = urls.current; return () => { m.forEach((u) => URL.revokeObjectURL(u)); m.clear(); }; }, []);

  const running = useMemo(() => jobs.filter((j) => !EDIT_FINAL.has(j.status)).map((j) => j.id), [jobs]);
  useEffect(() => {
    if (!running.length) return;
    const timer = setInterval(() => {
      void Promise.all(running.map((id) => getEditJob(id).catch(() => null))).then((fresh) => {
        setJobs((cur) => cur.map((j) => fresh.find((f) => f?.id === j.id) ?? j));
      });
    }, pollMs());
    return () => clearInterval(timer);
  }, [running]);

  const maxClips = limits?.max_clips ?? 12;
  const offs = useMemo(() => offsets(clips), [clips]);
  const length = timelineLength(clips);
  const total = Math.max(0, length - (transition !== "none" ? tSeconds * Math.max(0, clips.length - 1) : 0));
  const sel = clips.find((c) => c.uid === selUid) ?? null;
  const selIndex = sel ? clips.indexOf(sel) : -1;
  const loc = useMemo(() => locate(clips, t), [clips, t]);
  const curClip = loc ? clips[loc.index]! : null;
  const curUrl = curClip ? urls.current.get(sourceKey(curClip.source)) ?? null : null;

  const capsOn = !!limits?.captions; const trOn = !!limits?.transcribe?.available;
  const activeCap = captions.find((c) => t >= c.start && t < c.end) ?? null;
  const problems: string[] = [];
  if (captions.some((c) => !c.text.trim() || c.end - c.start < 0.2)) problems.push("יש כתובית בלי טקסט או קצרה מ-0.2 שניות.");
  if (limits && total > limits.max_total_seconds) problems.push(`התוצאה ארוכה מדי (מקסימום ${limits.max_total_seconds} שניות).`);
  if (limits && format === "gif" && total > limits.max_gif_seconds) problems.push(`GIF יכול להיות עד ${limits.max_gif_seconds} שניות.`);
  if (transition !== "none" && clips.length > 1 && clips.some((c) => effLen(c) < tSeconds * 2)) problems.push("יש קטע קצר מדי למעבר שבחרת.");
  if (clips.some((c) => c.end - c.start < 0.2)) problems.push("כל קטע חייב להיות באורך 0.2 שניות לפחות.");
  if (pipOn && !pip?.source) problems.push("בחר מקור לתמונה-בתוך-תמונה, או כבה אותה.");
  if (pipOn && pip && pip.end - pip.start < 0.5) problems.push("טווח הזמן של תמונה-בתוך-תמונה קצר מדי (חצי שנייה לפחות).");
  if (pipOn && pip && pip.end > total + 0.05) problems.push("תמונה-בתוך-תמונה חורגת מאורך התוצאה.");

  // ---- preview player (plays the local file; the final render happens on the server)
  const showAt = useCallback((time: number, autoplay: boolean) => {
    const list = clipsRef.current; const v = videoRef.current; const l = locate(list, time);
    if (!v || !l) return;
    const c = list[l.index]!; const url = urls.current.get(sourceKey(c.source));
    if (!url) { v.removeAttribute("src"); v.load(); return; }
    v.playbackRate = c.speed;
    if (v.getAttribute("data-url") !== url) {
      pending.current = l.sourceTime; v.setAttribute("data-url", url); v.src = url;
      if (autoplay) void v.play().catch(() => undefined);
    } else { v.currentTime = l.sourceTime; if (autoplay) void v.play().catch(() => undefined); }
  }, []);
  useEffect(() => { if (!playing) showAt(t, false); }, [t, clips, playing, showAt]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current; const list = clipsRef.current; if (!v) return;
      const cur = locate(list, tRef.current); if (!cur) { setPlaying(false); return; }
      const c = list[cur.index]!; const o = offsets(list)[cur.index]!;
      if (v.currentTime >= c.end - 0.03 || v.ended) {
        const next = list[cur.index + 1];
        if (!next) { v.pause(); setPlaying(false); setT(0); return; }
        if (!urls.current.get(sourceKey(next.source))) { v.pause(); setPlaying(false); toast("לקטע הבא אין תצוגה מקדימה בדפדפן. הוא ייערך בשרת בייצוא."); return; }
        const nt = offsets(list)[cur.index + 1]!; tRef.current = nt; setT(nt); showAt(nt, true);
      } else if (!v.paused) { const nt = o + (v.currentTime - c.start) / c.speed; tRef.current = nt; setT(nt); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, showAt]);
  const tRef = useRef(0); tRef.current = playing ? tRef.current : t;

  const togglePlay = () => {
    const v = videoRef.current; if (!v || !clips.length) return;
    if (playing) { v.pause(); setPlaying(false); return; }
    if (!curUrl) { toast("לקטע הזה אין תצוגה מקדימה בדפדפן. הוא ייערך בשרת בייצוא."); return; }
    const start = t >= length - 0.05 ? 0 : t; tRef.current = start; setT(start); showAt(start, true); setPlaying(true);
  };
  const seek = (time: number) => { const v = videoRef.current; v?.pause(); setPlaying(false); if (!Number.isFinite(time)) return;
    const nt = Math.min(Math.max(0, time), length); tRef.current = nt; setT(nt); };

  // ---- editing
  const addClip = (source: EditSource, label: string, duration: number) => {
    if (clips.length >= maxClips) { toast.error(`אפשר עד ${maxClips} קטעים.`); return; }
    const c: TClip = { uid: newKey(), source, label, duration, start: 0, end: r1(duration), speed: 1 };
    setClips((cur) => [...cur, c]); setSelUid(c.uid);
  };
  const patch = (uid: string, p: Partial<TClip>) => setClips((cur) => cur.map((c) => (c.uid === uid ? { ...c, ...p } : c)));
  const remove = (uid: string) => { setClips((cur) => cur.filter((c) => c.uid !== uid)); setSelUid(null); seek(0); };
  const move = (i: number, d: -1 | 1) => setClips((cur) => {
    const j = i + d; if (j < 0 || j >= cur.length) return cur;
    const next = [...cur]; [next[i], next[j]] = [next[j]!, next[i]!]; return next;
  });
  const split = () => {
    if (clips.length >= maxClips) { toast.error(`אפשר עד ${maxClips} קטעים.`); return; }
    const next = splitAt(clips, t, newKey());
    if (!next) { toast("אי אפשר לפצל כאן. כל חלק חייב להיות לפחות 0.2 שניות."); return; }
    setClips(next);
  };

  // drag a clip edge to trim; dx is converted to source seconds using the clip speed
  const startTrim = (c: TClip, edge: "start" | "end") => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    const x0 = e.clientX; const base = edge === "start" ? c.start : c.end; setSelUid(c.uid);
    const move = (ev: PointerEvent) => {
      const dSrc = ((ev.clientX - x0) / pps) * c.speed;
      patch(c.uid, edge === "start" ? { start: clampStart(c, base + dSrc) } : { end: clampEnd(c, base + dSrc) });
    };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };
  const trimKey = (c: TClip, edge: "start" | "end") => (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 0.1 : e.key === "ArrowLeft" ? -0.1 : 0; if (!d) return; e.preventDefault();
    patch(c.uid, edge === "start" ? { start: clampStart(c, c.start + d) } : { end: clampEnd(c, c.end + d) });
  };
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget; const rect = box.getBoundingClientRect();
    const at = (x: number) => seek((x - rect.left + box.scrollLeft) / pps);
    box.setPointerCapture(e.pointerId); at(e.clientX);
    const mv = (ev: PointerEvent) => at(ev.clientX);
    const up = () => { box.removeEventListener("pointermove", mv); box.removeEventListener("pointerup", up); box.removeEventListener("pointercancel", up); };
    box.addEventListener("pointermove", mv); box.addEventListener("pointerup", up); box.addEventListener("pointercancel", up);
  };

  const addCaption = () => {
    if (!capsOn) return;
    if (captions.length >= (limits?.captions?.max ?? 200)) { toast.error("יש יותר מדי כתוביות."); return; }
    const a = Math.min(t, Math.max(0, length - 0.2)); const b = Math.min(length, a + 2);
    if (b - a < 0.2) { toast("הוסף קודם קטע לציר."); return; }
    setCaptions((cur) => [...cur, { uid: newKey(), start: r1(a), end: r1(b), text: "כתובית חדשה" }].sort((x, y) => x.start - y.start));
  };
  const patchCap = (uid: string, p: Partial<TCaption>) => setCaptions((cur) => cur.map((c) => (c.uid === uid ? { ...c, ...p } : c)));
  const runRecognition = async () => {
    if (recognizing || !clips.length) return;
    setRecognizing(true);
    try {
      const keys = new Map<string, EditSource>(); clips.forEach((c) => keys.set(sourceKey(c.source), c.source));
      const found: TCaption[] = [];
      for (const [key, source] of keys) {
        let tr = await startTranscribe(source, lang);
        for (let i = 0; i < 1200 && tr.status !== "completed" && tr.status !== "failed"; i++) {
          if (!alive.current) return;
          await new Promise((r) => setTimeout(r, isMockMode() ? 600 : 2500));
          tr = await getTranscript(tr.transcript_id);
        }
        if (tr.status !== "completed" || !tr.segments) throw new Error(tr.error ? "זיהוי הדיבור נכשל. אפשר לנסות שוב." : "זיהוי הדיבור לא הסתיים.");
        captionsFromSegments(tr.segments, clips, key).forEach((g) => found.push({ uid: newKey(), ...g }));
      }
      if (!alive.current) return;
      setCaptions(found.sort((x, y) => x.start - y.start));
      toast.success(found.length ? `נוצרו ${found.length} כתוביות. אפשר לתקן אותן ברשימה.` : "לא זוהה דיבור בקטעים שבציר.");
    } catch (e) { if (alive.current) toast.error(errorText(e)); } finally { if (alive.current) setRecognizing(false); }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (!EDIT_UPLOAD_TYPES.includes(editContentType(file))) { toast.error("אפשר להעלות MP4, MOV או WEBM."); return; }
    if (limits && file.size > limits.max_upload_bytes) { toast.error("הקובץ גדול מדי."); return; }
    setProgress(0);
    try {
      const u = await uploadEditVideo(file, setProgress);
      urls.current.set(u.upload_id, URL.createObjectURL(file));
      setSources((s) => ({ ...s, uploads: [u, ...s.uploads] }));
      addClip({ upload_id: u.upload_id }, u.name, u.duration_seconds);
      toast.success("הסרטון הועלה והתווסף לציר.");
    } catch (e) { toast.error(errorText(e)); } finally { setProgress(null); if (fileRef.current) fileRef.current.value = ""; }
  };

  const request = () => ({
    clips: clips.map((c) => ({ source: c.source, start: c.start, end: c.end, speed: c.speed })),
    transition: transition === "none" ? { type: "none" as const } : { type: transition, duration: tSeconds },
    output: { format },
    ...(capsOn && captions.length ? { captions: toOutputCaptions(captions, clips, transition !== "none" ? tSeconds : 0), caption_style: capStyle } : {}),
    ...(pipOn && pip?.source ? { pip: { source: pip.source, position: pip.position, size: pip.size, start: r1(Math.max(0, pip.start)), end: r1(Math.min(pip.end, total)) } } : {}),
  });
  const exportIt = async () => {
    if (busy || !clips.length || problems.length) return;
    setBusy(true);
    try {
      const body = request();
      const sig = JSON.stringify(body);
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

  const trackW = Math.max(length * pps + 80, 320);
  const step = pps >= 60 ? 1 : pps >= 30 ? 2 : 5;
  const marks = Array.from({ length: Math.floor(trackW / pps / step) + 1 }, (_, i) => i * step);
  const numInput = "min-h-11 w-24 rounded-md border border-input bg-background px-3 text-base";

  return <section className="mx-auto max-w-6xl space-y-4 p-4 md:p-6" dir="rtl" aria-label="עריכת וידאו">
    <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">מדיה</h2>
        <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" className="sr-only" id="edit-file" aria-label="העלאת סרטון" onChange={(e) => void onFile(e.target.files?.[0])} />
        <Button className="min-h-11 w-full" variant="outline" disabled={progress !== null} onClick={() => fileRef.current?.click()}>
          {progress !== null ? <Loader2 className="animate-spin" /> : <Upload />}
          {progress !== null ? `מעלה… ${Math.round(progress * 100)}%` : "העלה סרטון"}
        </Button>
        <p className="text-xs text-muted-foreground">העריכה בשרת ואינה כרוכה בעלות.</p>
        {loading && <p role="status" className="text-sm text-muted-foreground">טוען…</p>}
        {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
        {(sources.uploads.length > 0 || sources.studio_clips.length > 0) && <ul className="space-y-2">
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

      <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="relative flex aspect-video max-h-[22rem] w-full items-center justify-center overflow-hidden rounded-lg bg-black">
          <video ref={videoRef} playsInline className={cn("h-full w-full", !curUrl && "hidden")} aria-label="תצוגה מקדימה"
            onLoadedMetadata={(e) => { if (pending.current !== null) { e.currentTarget.currentTime = pending.current; pending.current = null; } }} />
          {capsOn && activeCap && <p className={cn("pointer-events-none absolute inset-x-0 mx-auto max-w-[90%] text-center text-lg font-bold text-white sm:text-2xl", capStyle.position === "top" ? "top-4" : "bottom-4", capStyle.bg === "box" ? "w-fit rounded bg-black/70 px-3 py-1" : "[text-shadow:0_0_4px_#000,0_0_4px_#000,0_0_6px_#000]")}>{activeCap.text}</p>}
          {!curUrl && <p className="px-4 text-center text-sm text-white/70">{clips.length ? "אין תצוגה מקדימה בדפדפן לקטע הזה. הוא ייערך בשרת בייצוא." : "העלה סרטון כדי להתחיל."}</p>}
        </div>
        <div className="flex items-center justify-between gap-2" dir="ltr">
          <span className="w-28 text-sm tabular-nums text-muted-foreground">{clock(t)} / {clock(length)}</span>
          <Button size="icon" className="min-h-11 min-w-11 rounded-full" aria-label={playing ? "השהה" : "נגן"} disabled={!clips.length} onClick={togglePlay}>{playing ? <Pause /> : <Play />}</Button>
          <label className="flex w-28 items-center justify-end gap-2 text-xs text-muted-foreground">זום
            <input type="range" min={15} max={120} value={pps} onChange={(e) => setPps(Number(e.target.value))} className="w-16 accent-primary" aria-label="זום ציר הזמן" />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="min-h-11" disabled={!clips.length} onClick={split}><Scissors />פצל בסמן</Button>
          <Button variant="outline" className="min-h-11" disabled={!sel} onClick={() => sel && remove(sel.uid)}><Trash2 />מחק קטע</Button>
          <Button variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label="הזז קטע אחורה בציר" disabled={!sel || selIndex <= 0} onClick={() => move(selIndex, -1)}><ArrowRight /></Button>
          <Button variant="ghost" size="icon" className="min-h-11 min-w-11" aria-label="הזז קטע קדימה בציר" disabled={!sel || selIndex >= clips.length - 1} onClick={() => move(selIndex, 1)}><ArrowLeft /></Button>
        </div>

        <div dir="ltr" className="relative overflow-x-auto rounded-lg border border-border bg-muted/30 touch-pan-x" role="group" aria-label="ציר זמן"
          onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).dataset["ruler"]) scrub(e); }}>
          <div data-ruler="1" className="relative" style={{ width: trackW, height: capsOn ? 150 : 112 }}>
            <div data-ruler="1" className="relative h-7 cursor-col-resize border-b border-border">
              {marks.map((m) => <span key={m} data-ruler="1" className="absolute top-1 h-5 border-l border-border pl-1 text-[11px] text-muted-foreground" style={{ left: m * pps }}>{Math.floor(m / 60)}:{String(m % 60).padStart(2, "0")}</span>)}
            </div>
            {clips.map((c, i) => {
              const on = c.uid === selUid; const w = Math.max(effLen(c) * pps, 14);
              return <div key={c.uid} className={cn("absolute top-9 h-14 overflow-hidden rounded-md border-2", on ? "border-primary" : "border-transparent")}
                style={{ left: offs[i]! * pps, width: w, background: `linear-gradient(135deg, hsl(${HUES[i % HUES.length]} 45% 32%), hsl(${(HUES[i % HUES.length]! + 40) % 360} 45% 42%))` }}>
                <button type="button" aria-pressed={on} aria-label={`קטע ${i + 1}: ${c.label}`} onClick={() => setSelUid(c.uid)}
                  className="absolute inset-0 truncate px-4 text-start text-xs text-white">{c.label}{c.speed !== 1 ? ` · ${c.speed}x` : ""}</button>
                <span role="slider" tabIndex={0} aria-label={`חיתוך תחילת קטע ${i + 1}`} aria-valuemin={0} aria-valuemax={c.duration} aria-valuenow={c.start}
                  className="absolute inset-y-0 left-0 z-10 w-3 cursor-ew-resize bg-white/70 touch-none" onPointerDown={startTrim(c, "start")} onKeyDown={trimKey(c, "start")} />
                <span role="slider" tabIndex={0} aria-label={`חיתוך סוף קטע ${i + 1}`} aria-valuemin={0} aria-valuemax={c.duration} aria-valuenow={c.end}
                  className="absolute inset-y-0 right-0 z-10 w-3 cursor-ew-resize bg-white/70 touch-none" onPointerDown={startTrim(c, "end")} onKeyDown={trimKey(c, "end")} />
              </div>;
            })}
            {capsOn && captions.map((c) => <button key={c.uid} type="button" aria-label={`כתובית: ${c.text}`} onClick={() => seek(c.start)}
              className="absolute top-[98px] h-8 overflow-hidden whitespace-nowrap rounded-md border border-violet-400/60 bg-violet-500/30 px-2 text-start text-[11px] text-foreground"
              style={{ left: c.start * pps, width: Math.max((c.end - c.start) * pps, 14) }} dir="rtl">{c.text}</button>)}
            <div className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-foreground" style={{ left: t * pps }}><span className="-ml-[5px] block h-3 w-3 rounded-b-full bg-foreground" /></div>
            <p className="absolute bottom-1 left-2 text-[11px] text-muted-foreground" dir="rtl">טקסט, שכבות ומוזיקה יתווספו בשלב הבא.</p>
          </div>
        </div>
      </div>
    </div>

    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="text-lg font-semibold">כתוביות</h2>
      {!capsOn && <p className="text-sm text-muted-foreground">כתוביות יהיו זמינות אחרי עדכון השרת.</p>}
      {capsOn && <>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="שפת הדיבור" className="flex gap-2">
            {([["he", "עברית"], ["en", "אנגלית"]] as const).map(([id, label]) => <Button key={id} variant="outline" aria-pressed={lang === id} className={cn("min-h-11", lang === id && "border-primary bg-accent")} onClick={() => setLang(id)}>{label}</Button>)}
          </div>
          <Button className="min-h-11" disabled={!trOn || recognizing || !clips.length} onClick={() => void runRecognition()}>
            {recognizing && <Loader2 className="animate-spin" />}{recognizing ? "מזהה דיבור…" : captions.length ? "זהה דיבור מחדש" : "צור כתוביות אוטומטית"}
          </Button>
          <Button variant="outline" className="min-h-11" disabled={!clips.length} onClick={addCaption}><Plus />הוסף כתובית בסמן</Button>
        </div>
        <p className="text-xs text-muted-foreground">{trOn ? "הזיהוי רץ על השרת שלך, ללא עלות. סרטון של דקה לוקח כמה דקות. זיהוי מחדש מחליף את הרשימה." : "זיהוי אוטומטי עוד לא הותקן בשרת. אפשר להוסיף כתוביות ידנית."}</p>
        <div className="flex flex-wrap gap-4">
          {([["size", "גודל", [["small", "קטן"], ["medium", "בינוני"], ["large", "גדול"]]], ["position", "מיקום", [["bottom", "למטה"], ["top", "למעלה"]]], ["bg", "רקע", [["box", "תיבה כהה"], ["outline", "קו מתאר"]]]] as const).map(([key, title, opts]) =>
            <div key={key} role="group" aria-label={title} className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted-foreground">{title}</span>
              {opts.map(([id, label]) => <Button key={id} variant="outline" aria-pressed={capStyle[key] === id} className={cn("min-h-11", capStyle[key] === id && "border-primary bg-accent")} onClick={() => setCapStyle((c) => ({ ...c, [key]: id }))}>{label}</Button>)}
            </div>)}
        </div>
        {captions.length > 0 && <ul className="space-y-2">
          {captions.map((c, i) => <li key={c.uid} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
            <input value={c.text} maxLength={120} aria-label={`טקסט כתובית ${i + 1}`} onChange={(e) => patchCap(c.uid, { text: e.target.value })} className="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base" />
            <input type="number" inputMode="decimal" step={0.1} min={0} value={c.start} aria-label={`התחלת כתובית ${i + 1}`} className="min-h-11 w-20 rounded-md border border-input bg-background px-2 text-base" onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patchCap(c.uid, { start: Math.max(0, Math.min(v, c.end - 0.2)) }); }} />
            <input type="number" inputMode="decimal" step={0.1} min={0} value={c.end} aria-label={`סוף כתובית ${i + 1}`} className="min-h-11 w-20 rounded-md border border-input bg-background px-2 text-base" onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patchCap(c.uid, { end: Math.min(length, Math.max(v, c.start + 0.2)) }); }} />
            <Button size="icon" variant="ghost" className="min-h-11 min-w-11" aria-label={`מחק כתובית ${i + 1}`} onClick={() => setCaptions((cur) => cur.filter((x) => x.uid !== c.uid))}><Trash2 /></Button>
          </li>)}
        </ul>}
        <p className="text-xs text-muted-foreground">הכתוביות נצרבות בסרטון בייצוא. הזמנים שלהן נקבעים על ציר התוצאה.</p>
      </>}
    </div>

    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">{sel ? `קטע ${selIndex + 1}: ${sel.label}` : "מאפייני קטע"}</h2>
        {!sel && <p className="text-sm text-muted-foreground">בחר קטע בציר כדי לשנות חיתוך ומהירות.</p>}
        {sel && <>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2">התחלה
              <input type="number" inputMode="decimal" min={0} max={r1(sel.duration)} step={0.1} value={sel.start} className={numInput} aria-label="התחלה בשניות"
                onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch(sel.uid, { start: clampStart(sel, v) }); }} /></label>
            <label className="flex items-center gap-2">סוף
              <input type="number" inputMode="decimal" min={0} max={r1(sel.duration)} step={0.1} value={sel.end} className={numInput} aria-label="סוף בשניות"
                onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) patch(sel.uid, { end: clampEnd(sel, v) }); }} /></label>
          </div>
          <div role="group" aria-label="מהירות" className="flex flex-wrap gap-2">
            {EDIT_SPEEDS.map((s) => <Button key={s} variant="outline" aria-pressed={sel.speed === s} className={cn("min-h-11 min-w-14", sel.speed === s && "border-primary bg-accent")} onClick={() => patch(sel.uid, { speed: s })}>{s}x</Button>)}
          </div>
          <p className="text-xs text-muted-foreground">אורך המקור {sec(sel.duration)} · בתוצאה {sec(effLen(sel))}</p>
        </>}
      </div>

      <div className="h-fit rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">הגדרות ייצוא</h2>
        <fieldset className="mt-3">
          <legend className="mb-2 text-sm font-medium">מעבר בין קטעים</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="סוג מעבר">
            {(limits?.transitions ?? ["none", "fade"]).map((id) => <Button key={id} variant="outline" aria-pressed={transition === id} className={cn("min-h-11", transition === id && "border-primary bg-accent")} onClick={() => setTransition(id as EditTransitionType)}>{EDIT_TRANSITION_LABEL[id as EditTransitionType] ?? id}</Button>)}
          </div>
          {transition !== "none" && <label className="mt-3 flex flex-wrap items-center gap-3 text-sm">משך המעבר
            <select value={tSeconds} onChange={(e) => setTSeconds(Number(e.target.value))} className="min-h-11 rounded-md border border-input bg-background px-3 text-base">
              {[0.5, 1, 1.5, 2].map((s) => <option key={s} value={s}>{s} שנ׳</option>)}
            </select>
          </label>}
          {transition !== "none" && <p className="mt-1 text-xs text-muted-foreground">המעבר נראה בקובץ המיוצא, לא בתצוגה המקדימה.</p>}
        </fieldset>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-medium">תמונה-בתוך-תמונה (PiP)</legend>
          {!limits?.pip_positions && <p className="text-sm text-muted-foreground">PiP יהיה זמין אחרי עדכון השרת.</p>}
          {limits?.pip_positions && <>
            <Button variant="outline" className={cn("min-h-11", pipOn && "border-primary bg-accent")} onClick={() => {
              if (pipOn) { setPipOn(false); return; }
              setPipOn(true);
              if (!pip) {
                const first = sources.uploads[0] ? { upload_id: sources.uploads[0].upload_id } : sources.studio_clips[0] ? { job_id: sources.studio_clips[0].job_id } : null;
                const label = sources.uploads[0]?.name ?? sources.studio_clips[0]?.prompt ?? "";
                if (first) setPip({ source: first, label, position: "br", size: 0.3, start: 0, end: Math.min(2, total) });
              }
            }}><Plus />{pipOn ? "הסר שכבת PiP" : "הוסף שכבת PiP"}</Button>
            {pipOn && pip && <div className="mt-3 space-y-3">
              <label className="flex flex-wrap items-center gap-2 text-sm">מקור
                <select value={sourceKey(pip.source)} onChange={(e) => {
                  const u = sources.uploads.find((x) => x.upload_id === e.target.value);
                  const s = sources.studio_clips.find((x) => x.job_id === e.target.value);
                  if (u) setPip({ ...pip, source: { upload_id: u.upload_id }, label: u.name });
                  else if (s) setPip({ ...pip, source: { job_id: s.job_id }, label: s.prompt || "קליפ מהסטודיו" });
                }} className="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base">
                  {sources.uploads.map((u) => <option key={u.upload_id} value={u.upload_id}>{u.name}</option>)}
                  {sources.studio_clips.map((s) => <option key={s.job_id} value={s.job_id}>{s.prompt || "קליפ מהסטודיו"}</option>)}
                </select>
              </label>
              <div role="group" aria-label="מיקום PiP" className="flex flex-wrap gap-2">
                {(limits.pip_positions as PipPosition[]).map((id) => <Button key={id} size="sm" variant="outline" aria-pressed={pip.position === id} className={cn("min-h-11", pip.position === id && "border-primary bg-accent")} onClick={() => setPip({ ...pip, position: id })}>{PIP_POSITION_LABEL[id]}</Button>)}
              </div>
              <label className="flex flex-wrap items-center gap-3 text-sm">גודל {Math.round(pip.size * 100)}%
                <input type="range" min={limits.pip_size?.min ?? 0.15} max={limits.pip_size?.max ?? 0.6} step={0.01} value={pip.size} onChange={(e) => setPip({ ...pip, size: Number(e.target.value) })} className="min-h-11 flex-1 accent-primary" />
              </label>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-2">מ-שנייה
                  <input type="number" inputMode="decimal" min={0} step={0.1} value={pip.start} className="min-h-11 w-20 rounded-md border border-input bg-background px-2 text-base" onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setPip({ ...pip!, start: Math.max(0, Math.min(v, pip!.end - 0.5)) }); }} /></label>
                <label className="flex items-center gap-2">עד-שנייה
                  <input type="number" inputMode="decimal" min={0} step={0.1} value={pip.end} className="min-h-11 w-20 rounded-md border border-input bg-background px-2 text-base" onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setPip({ ...pip!, end: Math.max(v, pip!.start + 0.5) }); }} /></label>
              </div>
            </div>}
          </>}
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
    </div>

    <div className="rounded-xl border border-border bg-card p-4">
      <h2 className="text-lg font-semibold">העריכות שלי</h2>
      {!jobs.length && <p className="mt-2 text-sm text-muted-foreground">עוד אין עריכות.</p>}
      <ul className="mt-3 space-y-3">{jobs.map((j) => <JobCard key={j.id} job={j} busy={busy} onCancel={() => void cancel(j.id)} />)}</ul>
    </div>
  </section>;
}
