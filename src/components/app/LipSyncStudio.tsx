import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { isMockMode, type VideoModel } from "@/lib/api";
import { DEFAULT_LIP_SYNC, lipSyncEstimate, selectedAudioRange } from "@/lib/lipSync";
import {
  cancelStudioJob, confirmStudioJob, createStudioJob, FINAL_STATUSES, getStudioInfo, getStudioJob, listStudioJobs,
  RUNNING_STATUSES, STUDIO_AUDIO_TYPES, STUDIO_IMAGE_TYPES, STUDIO_STATUS_LABEL, StudioError, studioContentType, studioFileUrl,
  studioModelsAsVideoModels, uploadStudioFile, type StudioInfo, type StudioJob, type StudioUpload,
} from "@/lib/videoStudio";

const pollMs = () => (isMockMode() ? 2_000 : 15_000);
const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const fmtTime = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
};
const errorText = (e: unknown) => (e instanceof Error ? e.message : "הבקשה נכשלה");

function actualCost(j: StudioJob): string {
  if (j.usage.actual_cost != null && j.usage.actual_cost_verified) return usd(j.usage.actual_cost);
  return FINAL_STATUSES.has(j.status) ? "עלות בפועל לא אומתה" : "תתקבל בסיום";
}

function JobCard({ job, onCancel, busy }: { job: StudioJob; onCancel?: (() => void) | undefined; busy: boolean }) {
  const play = studioFileUrl(job);
  const download = studioFileUrl(job, true);
  const clip = job.audio_clip;
  return <li className="space-y-2 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-medium">{STUDIO_STATUS_LABEL[job.status]}{job.status === "processing" && job.progress != null ? ` · ${job.progress}%` : ""}</span>
      <span className="text-xs text-muted-foreground">{fmtTime(job.created_at)}</span>
    </div>
    <p className="text-sm">{clip.is_full ? "השיר המלא" : `קטע מ־${clip.start_seconds.toFixed(1)} שניות`} · {clip.duration_seconds.toFixed(1)} שניות · {job.resolution}</p>
    <p className="text-sm">הערכה: {usd(job.usage.estimated_cost)} · בפועל: {actualCost(job)}</p>
    {job.prompt && <p className="line-clamp-2 text-xs text-muted-foreground">{job.prompt}</p>}
    {job.status === "uncertain" && <p role="alert" className="text-sm text-destructive">
      הספק לא ענה באופן ברור. המשימה לא נשלחה שוב. לפני שיוצרים משימה חדשה, כדאי לבדוק בדף הפעילות של OpenRouter אם נוצר חיוב.
    </p>}
    {job.status === "failed" && job.error && <p role="alert" className="text-sm text-destructive">{job.error}</p>}
    {job.status === "completed" && play && <div className="space-y-2">
      <video controls playsInline preload="metadata" src={play} className="w-full rounded-md bg-black" aria-label="הקליפ שהופק" />
      {download && <a href={download} download className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline">הורדת MP4</a>}
    </div>}
    {onCancel && job.status === "awaiting_confirmation" && <Button variant="outline" className="min-h-11" disabled={busy} onClick={onCancel}>ביטול ההצעה</Button>}
  </li>;
}

export function LipSyncStudio({ visual, audio }: { visual: File | null; audio: File | null }) {
  const [info, setInfo] = useState<StudioInfo | null>(null);
  const [models, setModels] = useState<VideoModel[]>([]);
  const [modelId, setModelId] = useState<string>(DEFAULT_LIP_SYNC.model);
  const [resolution, setResolution] = useState<string>(DEFAULT_LIP_SYNC.resolution);
  const [start, setStart] = useState<number>(DEFAULT_LIP_SYNC.start);
  const [duration, setDuration] = useState<number>(DEFAULT_LIP_SYNC.duration);
  const [full, setFull] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [prompt, setPrompt] = useState("");
  const [catalogMessage, setCatalogMessage] = useState("");
  const [audioError, setAudioError] = useState("");
  const [quote, setQuote] = useState<{ job: StudioJob; sig: string } | null>(null);
  const [jobs, setJobs] = useState<StudioJob[]>([]);
  const [busy, setBusy] = useState<"" | "prepare" | "confirm" | "cancel">("");
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const uploads = useRef(new Map<string, StudioUpload>());
  const lastKey = useRef<{ sig: string; key: string } | null>(null);

  const upsert = (j: StudioJob) => setJobs((list) => [j, ...list.filter((x) => x.id !== j.id)]);

  // Catalog, prices and limits come from the server (never hard-coded).
  useEffect(() => {
    let active = true;
    getStudioInfo().then((next) => {
      if (!active) return;
      if (!next) { setCatalogMessage("מחירון הספק לא זמין כרגע; חישוב עלות והפעלה לא יתאפשרו"); return; }
      setInfo(next);
      const list = studioModelsAsVideoModels(next);
      setModels(list);
      if (!list.some((m) => m.id === DEFAULT_LIP_SYNC.model)) {
        const first = list[0];
        if (first) { setModelId(first.id); setResolution(first.supported_resolutions?.[0] ?? "1080p"); }
      }
      if (!list.length) setCatalogMessage("השרת לא החזיר מודלים זמינים לסטודיו");
      else if (isMockMode()) setCatalogMessage("מצב הדגמה: מחירים לדוגמה, שום דבר לא נשלח ולא מחויב");
      else if (next.prices_stale) setCatalogMessage("המחירון לא עודכן לאחרונה; חישוב העלות ייחסם עד שיתעדכן");
    }).catch(() => { if (active) setCatalogMessage("לא ניתן לטעון את מחירון השרת; לא תתאפשר הפעלה"); });
    listStudioJobs().then((list) => { if (active) setJobs(list); }).catch(() => { /* history is optional */ });
    return () => { active = false; };
  }, []);

  // Song length, read in the browser to build the start/length picker.
  useEffect(() => {
    setTotal(null); setAudioError("");
    if (!audio) return;
    const url = URL.createObjectURL(audio);
    const media = document.createElement("audio");
    media.preload = "metadata";
    media.onloadedmetadata = () => {
      if (Number.isFinite(media.duration) && media.duration > 0) setTotal(media.duration);
      else setAudioError("לא ניתן לזהות את משך השיר; ההערכה אינה זמינה");
    };
    media.onerror = () => setAudioError("לא ניתן לקרוא את קובץ השמע");
    media.src = url;
    return () => {
      media.onloadedmetadata = null; media.onerror = null;
      media.removeAttribute("src"); media.load(); URL.revokeObjectURL(url);
    };
  }, [audio]);

  // The server keeps working when the browser is closed: follow every job it is still running.
  const running = jobs.filter((j) => RUNNING_STATUSES.has(j.status)).map((j) => j.id).join(",");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      for (const id of running.split(",")) {
        getStudioJob(id).then((j) => {
          upsert(j);
          setQuote((q) => (q && q.job.id === j.id ? { ...q, job: j } : q));
        }).catch(() => { /* next tick */ });
      }
    }, pollMs());
    return () => clearInterval(timer);
  }, [running]);

  const model = models.find((entry) => entry.id === modelId);
  const range = total == null ? null : selectedAudioRange(total, start, duration, full);
  const estimate = range ? lipSyncEstimate(model, resolution, range.duration) : null;
  const cap = info ? (full ? info.caps_usd.full : info.caps_usd.trial) : null;
  const studioModel = info?.models.find((m) => m.id === modelId);
  const imageType = visual ? studioContentType(visual) : "";
  const audioType = audio ? studioContentType(audio) : "";
  const imageValid = !!visual && STUDIO_IMAGE_TYPES.includes(imageType);
  const audioValid = !!audio && STUDIO_AUDIO_TYPES.includes(audioType);
  const imageTooBig = !!visual && !!info && visual.size > info.limits.max_image_bytes;
  const audioTooBig = !!audio && !!info && audio.size > info.limits.max_audio_bytes;
  const lengthProblem = range && studioModel
    ? range.duration < studioModel.min_seconds ? `הקטע קצר מדי (מינימום ${studioModel.min_seconds} שניות)`
      : range.duration > studioModel.max_seconds ? `הקטע ארוך מדי (מקסימום ${studioModel.max_seconds} שניות)` : ""
    : "";
  const sig = JSON.stringify([modelId, resolution, prompt.trim(), visual && fileKey(visual), audio && fileKey(audio), full, full ? null : start, full ? null : duration]);
  const pending = quote && quote.sig === sig && quote.job.status === "awaiting_confirmation" ? quote.job : null;
  const canPrepare = !!info && !info.prices_stale && !!model && imageValid && audioValid && !imageTooBig && !audioTooBig
    && !!range && !lengthProblem && !!prompt.trim() && !busy;
  const canConfirm = !!pending && !!info?.generation_enabled && !busy;

  async function ensureUpload(file: File, label: string): Promise<StudioUpload> {
    const key = fileKey(file);
    const have = uploads.current.get(key);
    if (have && Date.parse(have.expires_at) - Date.now() > 3_600_000) return have;
    const up = await uploadStudioFile(file, (p) => setProgress(`מעלה ${label}: ${Math.round(p * 100)}%`));
    uploads.current.set(key, up);
    return up;
  }

  async function prepare() {
    if (!canPrepare || !visual || !audio || !range) return;
    setBusy("prepare"); setMessage(null);
    try {
      const image = await ensureUpload(visual, "תמונה");
      const song = await ensureUpload(audio, "שמע");
      setProgress("חותך את הקטע ומחשב עלות בשרת...");
      // Same inputs -> same key, so a retry returns the same job instead of a new one.
      const key = lastKey.current?.sig === sig ? lastKey.current.key : crypto.randomUUID();
      lastKey.current = { sig, key };
      const job = await createStudioJob({
        model: modelId, prompt: prompt.trim(), resolution, idempotency_key: key,
        audio_clip: { upload_id: song.upload_id, start_seconds: full ? 0 : start, duration_seconds: full ? range.duration : duration, is_full: full },
        visual_image: { upload_id: image.upload_id },
      }, total ?? undefined);
      setQuote({ job, sig });
      upsert(job);
      if (job.status !== "awaiting_confirmation") setMessage({ error: false, text: `כבר קיימת משימה לבקשה הזו (${STUDIO_STATUS_LABEL[job.status]}).` });
    } catch (e) {
      if (e instanceof StudioError && e.code === "upload_not_found") uploads.current.clear();
      if (e instanceof StudioError && e.code === "over_budget_cap" && typeof e.data["estimated_cost"] === "number" && typeof e.data["cap"] === "number") {
        setMessage({ error: true, text: `${e.message} (הערכה ${usd(e.data["estimated_cost"])}, תקרה ${usd(e.data["cap"])})` });
      } else setMessage({ error: true, text: errorText(e) });
    } finally { setBusy(""); setProgress(""); }
  }

  async function approve() {
    if (!canConfirm || !pending) return;
    setBusy("confirm"); setMessage(null);
    try {
      const job = await confirmStudioJob(pending.id, pending.usage.estimated_cost);
      setQuote({ job, sig }); upsert(job);
      if (job.status === "uncertain") setMessage({ error: true, text: "הספק לא ענה באופן ברור. המשימה לא נשלחה שוב." });
      else if (job.status === "failed") setMessage({ error: true, text: job.error ?? "הספק דחה את הבקשה." });
    } catch (e) {
      if (e instanceof StudioError && (e.code === "price_changed" || e.code === "confirmation_mismatch") && typeof e.data["estimated_cost"] === "number") {
        const next = e.data["estimated_cost"];
        setQuote({ job: { ...pending, usage: { ...pending.usage, estimated_cost: next } }, sig });
        setMessage({ error: true, text: `${e.message} הערכה חדשה: ${usd(next)}` });
      } else if (e instanceof StudioError && (e.code === "timeout" || e.code === "network")) {
        // The request may have reached the server. Never send it again: read the job status instead.
        setMessage({ error: true, text: "לא התקבלה תשובה מהשרת. הבקשה לא תישלח שוב; בודק את מצב המשימה..." });
        try { const job = await getStudioJob(pending.id); setQuote({ job, sig }); upsert(job); setMessage({ error: false, text: `מצב המשימה: ${STUDIO_STATUS_LABEL[job.status]}` }); }
        catch { setMessage({ error: true, text: "לא התקבלה תשובה מהשרת. הבקשה לא תישלח שוב. רענן את הדף בעוד דקה כדי לראות את המצב." }); }
      } else {
        if (e instanceof StudioError && e.code === "quote_expired") setQuote(null);
        setMessage({ error: true, text: errorText(e) });
      }
    } finally { setBusy(""); }
  }

  async function cancel(job: StudioJob) {
    setBusy("cancel"); setMessage(null);
    try { const next = await cancelStudioJob(job.id); upsert(next); setQuote((q) => (q && q.job.id === next.id ? null : q)); }
    catch (e) { setMessage({ error: true, text: errorText(e) }); }
    finally { setBusy(""); }
  }

  const inputClass = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base";
  return <div className="space-y-4 border-t border-border pt-4" aria-label="הכנת קליפ מוזיקלי">
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <label className="min-w-0 space-y-2"><span className="block text-sm">מודל עם קלט אודיו</span><select aria-label="מודל סנכרון שפתיים" value={modelId} className={inputClass} disabled={!models.length} onChange={(event) => {
        const next = models.find((entry) => entry.id === event.target.value);
        if (!next) return;
        setModelId(next.id);
        if (!next.supported_resolutions?.includes(resolution)) setResolution(next.supported_resolutions?.[0] ?? "1080p");
      }}>{models.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
      <label className="space-y-2"><span className="block text-sm">רזולוציה</span><select aria-label="רזולוציית סנכרון שפתיים" value={resolution} className={inputClass} disabled={!model} onChange={(event) => setResolution(event.target.value)}>{model?.supported_resolutions?.map((value) => <option key={value}>{value}</option>)}</select></label>
    </div>
    {catalogMessage && <p className="text-xs text-muted-foreground">{catalogMessage}</p>}
    <label className="block space-y-2"><span className="text-sm">פרומפט תנועה ושירה</span><textarea aria-label="פרומפט תנועה ושירה" rows={3} maxLength={1200} value={prompt} placeholder="לדוגמה: שר ברגש, מנגן בגיטרה, תנועות גוף עדינות" onChange={(event) => setPrompt(event.target.value)} className="w-full rounded-md border border-input bg-background p-3 text-base" /></label>
    <fieldset className="flex flex-wrap gap-4"><legend className="mb-2 text-sm">טווח עיבוד</legend>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="lip-range" checked={!full} onChange={() => setFull(false)} />קטע ניסיון</label>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="lip-range" checked={full} onChange={() => setFull(true)} />השיר המלא</label>
    </fieldset>
    {!full && <div className="grid gap-4 md:grid-cols-2">
      <label className="space-y-2"><span className="block text-sm">נקודת התחלה בשניות</span><input aria-label="נקודת התחלה בשניות" type="number" min={0} step={0.1} value={start} onChange={(event) => setStart(event.target.valueAsNumber)} className={inputClass} /></label>
      <label className="space-y-2"><span className="block text-sm">משך ניסיון בשניות</span><input aria-label="משך ניסיון בשניות" type="number" min={0.1} step={0.1} value={duration} onChange={(event) => setDuration(event.target.valueAsNumber)} className={inputClass} /></label>
    </div>}
    {total != null && <p className="text-sm">משך השיר: {total.toFixed(1)} שניות{range ? ` · לעיבוד: ${range.duration.toFixed(1)} שניות` : " · הקטע חורג מטווח השיר"}</p>}
    {audioError && <p role="alert" className="text-sm text-destructive">{audioError}</p>}
    {visual && !imageValid && <p role="alert" className="text-sm text-destructive">לקליפ המוזיקלי יש לבחור תמונה בפורמט JPG או PNG</p>}
    {audio && !audioValid && <p role="alert" className="text-sm text-destructive">לקליפ המוזיקלי יש לבחור קובץ MP3 או WAV</p>}
    {imageTooBig && <p role="alert" className="text-sm text-destructive">התמונה גדולה מדי</p>}
    {audioTooBig && <p role="alert" className="text-sm text-destructive">קובץ השמע גדול מדי</p>}
    {lengthProblem && <p role="alert" className="text-sm text-destructive">{lengthProblem}</p>}

    <div className="space-y-2 border-y border-border py-3" role="status">
      {pending
        ? <p className="font-medium">עלות משוערת מהשרת: {usd(pending.usage.estimated_cost)} · תקרה {usd(pending.usage.cap)} · {pending.audio_clip.duration_seconds.toFixed(1)} שניות</p>
        : <p className="font-medium">הערכה מקומית: {estimate == null ? "ממתינה לשיר ולמחירון" : `$${estimate.toFixed(3)}`}{cap != null && estimate != null && estimate > cap ? ` · חורג מהתקרה (${usd(cap)})` : ""}</p>}
      <p className="text-xs text-muted-foreground">
        {pending ? "העלות נקבעת לפי אורך הקטע שנחתך בשרת. העלות בפועל תוצג מהספק בסיום." : "הערכה בלבד. העלות המחייבת מחושבת בשרת אחרי חיתוך הקטע, לפני כל חיוב."}
      </p>
    </div>

    {progress && <p className="text-sm" role="status">{progress}</p>}
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-destructive" : "text-sm"}>{message.text}</p>}
    {info && !info.generation_enabled && <p className="text-sm text-muted-foreground">הגנרציה עוד לא הופעלה בשרת. אפשר לחשב עלות, אבל אישור והפעלה חסומים. שום דבר לא נשלח ולא חויב.</p>}

    <div className="flex flex-wrap gap-2">
      <Button variant="outline" className="min-h-11" disabled={!canPrepare} onClick={() => void prepare()}>{busy === "prepare" ? "מחשב..." : pending ? "חשב עלות מחדש" : "חשב עלות מדויקת"}</Button>
      <Button className="min-h-11" disabled={!canConfirm} onClick={() => void approve()}>{busy === "confirm" ? "שולח..." : `אישור עלות והפעלה${pending ? ` · ${usd(pending.usage.estimated_cost)}` : ""}`}</Button>
      {pending && <Button variant="ghost" className="min-h-11" disabled={!!busy} onClick={() => void cancel(pending)}>ביטול</Button>}
    </div>
    <p className="text-xs text-muted-foreground">אורך הסרטון שווה לאורך הקטע. אין פיצול אוטומטי. איכות השירה בעברית ותנועות הנגינה אינן מובטחות.</p>

    {jobs.length > 0 && <section className="space-y-2" aria-label="היסטוריית קליפים">
      <h3 className="text-sm font-medium">היסטוריה</h3>
      <ul className="space-y-2">{jobs.map((j) => <JobCard key={j.id} job={j} busy={!!busy} onCancel={pending && pending.id === j.id ? undefined : () => void cancel(j)} />)}</ul>
    </section>}
  </div>;
}
