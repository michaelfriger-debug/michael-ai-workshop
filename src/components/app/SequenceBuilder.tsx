import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Download, Film, Loader2, Play, X } from "lucide-react";
import { getVideoMerge, startVideoMerge, videoMergeFileUrl, type VideoMergeStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

export type SeqClip = { id: string; title: string; url: string; seconds: number | null; narration?: string };

/** Builds one movie out of several generated clips: order them, play them back to back, join and download. */
export function SequenceBuilder({ clips, onMove, onRemove, onClear }: {
  clips: SeqClip[];
  onMove: (index: number, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [mergeId, setMergeId] = useState<string | null>(null);
  const [status, setStatus] = useState<VideoMergeStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const mergeLock = useRef(false);
  const selectionRef = useRef("");

  const total = clips.reduce((s, c) => s + (c.seconds ?? 0), 0);
  const safeIndex = Math.min(index, Math.max(0, clips.length - 1));
  const current = clips[safeIndex];

  // A new order/selection invalidates a finished merge
  const key = clips.map((c) => c.id).join("|");
  selectionRef.current = key;
  useEffect(() => { setMergeId(null); setStatus(null); setPlaying(false); }, [key]);
  useEffect(() => { if (index > clips.length - 1) setIndex(Math.max(0, clips.length - 1)); }, [clips.length, index]);

  // Switch source when the current clip changes; keep playing if we're in "play all"
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !current) return;
    v.load();
    if (playing) void v.play().catch(() => setPlaying(false));
  }, [current?.id, current?.url, safeIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  const playAll = () => {
    setPlaying(true);
    if (safeIndex !== 0) { setIndex(0); return; }
    const v = videoRef.current;
    if (v) { v.currentTime = 0; void v.play().catch(() => setPlaying(false)); }
  };
  const stopPlay = () => { setPlaying(false); videoRef.current?.pause(); };
  const onEnded = () => {
    if (playing && safeIndex < clips.length - 1) setIndex(safeIndex + 1);
    else setPlaying(false);
  };

  // Poll the merge job
  useEffect(() => {
    if (!mergeId || status?.status === "done" || status?.status === "failed") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try { const next = await getVideoMerge(mergeId); if (!stopped) setStatus(next); }
      catch { /* Retry GET without starting another merge. */ }
      if (!stopped) timer = setTimeout(() => { void tick(); }, 2000);
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [mergeId, status?.status]);
  useEffect(() => {
    if (status?.status === "done") toast.success("הסרט מוכן להורדה");
    if (status?.status === "failed") toast.error(status.error ? `החיבור נכשל: ${status.error}` : "החיבור נכשל");
  }, [status?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const merge = async () => {
    if (mergeLock.current || status?.status === "working") return;
    if (clips.length < 2) { toast("בחר לפחות שני סרטונים לחיבור"); return; }
    mergeLock.current = true;
    const selection = key;
    setStarting(true);
    try {
      const r = await startVideoMerge(clips.map((c) => c.id));
      if (selectionRef.current !== selection) return;
      setMergeId(r.id);
      setStatus({ status: "working", step: "downloading", total: clips.length });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "החיבור נכשל");
    } finally { mergeLock.current = false; setStarting(false); }
  };

  const working = status?.status === "working";
  const stepTxt = status?.step === "joining" ? "מחבר את הקליפים…" : "מוריד את הקליפים…";
  const btn = "flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50";

  const exportLinks = () => {
    const data = clips.map((clip, i) => ({ index: i + 1, title: clip.title, url: clip.url, narration: clip.narration || "", seconds: clip.seconds }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "video-links.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="rounded-xl border border-primary/50 bg-card p-4" dir="rtl">
      <div className="flex items-center gap-2">
        <Film className="size-5 text-muted-foreground" aria-hidden />
        <h2 className="flex-1 text-lg font-semibold">בונה רצף</h2>
        <span className="text-xs text-muted-foreground">{clips.length} קליפים{total ? ` · ${total} שניות` : ""}</span>
        <button type="button" onClick={onClear} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">נקה</button>
      </div>

      {current && (
        <div className="mt-2">
          <video ref={videoRef} src={current.url} controls playsInline preload="metadata" onEnded={onEnded} className="w-full rounded-lg bg-black" />
          {current.narration && <p dir="rtl" aria-live="polite" className="mt-2 rounded-lg bg-muted p-3 text-center text-base">{current.narration}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>קליפ {safeIndex + 1} מתוך {clips.length}</span>
            <span>· לפני: {safeIndex > 0 ? `קליפ ${safeIndex}` : "אין"}</span>
            <span>· אחרי: {safeIndex < clips.length - 1 ? `קליפ ${safeIndex + 2}` : "אין"}</span>
            <div className="flex-1" />
            {playing
              ? <button type="button" onClick={stopPlay} className={btn}>עצור רצף</button>
              : <button type="button" onClick={playAll} className={btn}><Play className="size-4" /> נגן ברצף</button>}
          </div>
        </div>
      )}

      <button type="button" onClick={exportLinks} className={btn}>הורד קובץ קישורי סרטונים</button>
      <p className="mt-2 text-xs text-muted-foreground">מעבר בין קטעים עשוי לכלול טעינה קצרה. לרצף בקובץ אחד השתמש בחיבור בשרת. כתוביות התצוגה מוצגות לפי הקטע, ללא תזמון מילים.</p>
      <ol className="mt-3 space-y-1.5">
        {clips.map((c, i) => (
          <li key={c.id} className={cn("flex items-center gap-2 rounded-lg border border-border px-2", i === safeIndex && "border-primary bg-accent/50")}>
            <button type="button" onClick={() => { setIndex(i); setPlaying(false); }} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-start">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-sm">{c.title}</span>
              {c.seconds != null && <span className="shrink-0 text-xs text-muted-foreground">{c.seconds} שנ׳</span>}
            </button>
            <a href={c.url} download target="_blank" rel="noopener noreferrer" aria-label="הורד קטע" className="grid size-11 place-items-center"><Download className="size-4" /></a>
            <button type="button" disabled={i === 0} onClick={() => onMove(i, -1)} aria-label="הזז למעלה" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent disabled:opacity-30"><ArrowUp className="size-4" /></button>
            <button type="button" disabled={i === clips.length - 1} onClick={() => onMove(i, 1)} aria-label="הזז למטה" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent disabled:opacity-30"><ArrowDown className="size-4" /></button>
            <button type="button" onClick={() => onRemove(c.id)} aria-label="הסר מהרצף" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent"><X className="size-4" /></button>
          </li>
        ))}
      </ol>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {status?.status === "done" && mergeId ? (
          <a href={videoMergeFileUrl(mergeId)} download className="flex min-h-11 items-center gap-1.5 rounded-lg bg-send px-4 text-sm font-medium text-send-foreground">
            <Download className="size-4" /> הורד את הסרט{status.size ? ` (${(status.size / 1048576).toFixed(1)} MB)` : ""}
          </a>
        ) : (
          <button type="button" onClick={() => { void merge(); }} disabled={starting || working || clips.length < 2}
            className="flex min-h-11 items-center gap-1.5 rounded-lg bg-send px-4 text-sm font-medium text-send-foreground disabled:opacity-50">
            {(starting || working) ? <Loader2 className="size-4 animate-spin" /> : <Film className="size-4" />}
            {working ? stepTxt : "חבר לסרט אחד"}
          </button>
        )}
        {status?.status === "done" && <button type="button" onClick={() => { setMergeId(null); setStatus(null); }} className={btn}>חבר מחדש</button>}
      </div>
      {clips.length < 2 && <p className="mt-2 text-xs text-muted-foreground">סמן לפחות שני סרטונים כדי לחבר אותם.</p>}
      <p className="mt-2 text-xs text-muted-foreground">החיבור נעשה בשרת, ולכן אפשר לסגור את הדף. קליפים בגדלים שונים מותאמים לגודל של הראשון.</p>
    </section>
  );
}
