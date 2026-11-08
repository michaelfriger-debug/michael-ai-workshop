import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, Check, Clapperboard, Download, ImagePlus, Loader2, Music, Pause, Play, Plus, RefreshCw, Trash2, Wand2 } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { SequenceBuilder, type SeqClip } from "@/components/app/SequenceBuilder";
import {
  createVideo, getVideo, getVideoLastFrame, getVideoMerge, getVideoModels, planStoryNarration, startStoryRender,
  STORY_VOICES, uploadStoryMusic, videoMergeFileUrl, videoPricePerSecond, type VideoModel,
} from "@/lib/api";
import { STYLE_PRESETS, autoSceneCount, composeScenePrompt, createStoryboard } from "@/lib/storyboard";
import { generateImage, videoJobUrl } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/story")({
  head: () => ({
    meta: [
      { title: "סיפור לסרט · Michael AI" },
      { name: "description", content: "סוכן שהופך סיפור לסרט: אוטומטי או עם אישור אחרי כל סצנה" },
    ],
  }),
  component: StoryPage,
});

// ---------- Types + storage (this browser only) ----------
const STORE_KEY = "michael-ai-stories";
type SceneStatus = "idle" | "generating" | "review" | "approved" | "failed";
type Scene = {
  id: string; prompt: string; status: SceneStatus;
  camera?: string; duration?: number; firstFrame?: string; imageError?: string; estimate?: number;
  jobId?: string | undefined; url?: string | undefined; expiresAt?: number | undefined;
  cost?: number | undefined; error?: string | undefined; startedAt?: number | undefined;
  narration?: string | undefined;
};
type Story = {
  imageSpent: number; imageCostUnknown: boolean;
  sequenceIds: string[];
  title: string; globalStyle: string; styleId: string; autoCount: boolean; imageModel: string;
  text: string; count: number; modelId: string;
  duration: number | null; aspect: string | null; resolution: string | null;
  audio: boolean; continuity: boolean; mode: "auto" | "step"; cap: string;
  scenes: Scene[]; phase: "idle" | "running" | "paused"; extraSpent: number;
  startImage: string; endImage: string; charImage: string;
  narrate: boolean; subs: boolean; voice: string; musicId: string; musicName: string; musicVol: number; clipVol: number;
};
const EMPTY: Story = {
  imageSpent: 0, imageCostUnknown: false,
  sequenceIds: [],
  title: "", globalStyle: STYLE_PRESETS[0].anchor, styleId: "real", autoCount: true, imageModel: "",
  text: "", count: 4, modelId: "", duration: null, aspect: null, resolution: null,
  audio: false, continuity: true, mode: "step", cap: "", scenes: [], phase: "idle", extraSpent: 0, startImage: "", endImage: "", charImage: "",
  narrate: true, subs: true, voice: "he-IL-AvriNeural", musicId: "", musicName: "", musicVol: 30, clipVol: 40,
};
function load(): Story {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) || localStorage.getItem("michael-ai-story-v1") || "null") as Story | null;
    if (!v || !Array.isArray(v.scenes)) return EMPTY;
    // never resume spending by itself after a reload
    return { ...EMPTY, ...v, phase: v.phase === "running" ? "paused" : v.phase,
      scenes: v.scenes.map((scene) => scene.status === "generating" && !scene.jobId
        ? { ...scene, status: "failed" as const, error: "הבקשה נקטעה לפני שמירת מזהה. בדוק אצל הספק לפני ניסיון נוסף כדי למנוע חיוב כפול." }
        : scene),
    };
  } catch { return EMPTY; }
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
/** Shrinks an uploaded image to max 1280px JPEG so it is light to store and send. */
function shrinkImage(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("קריאת התמונה נכשלה")); };
    img.src = url;
  });
}
const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const STATUS_TXT: Record<SceneStatus, string> = {
  idle: "בתור", generating: "מייצר…", review: "ממתין לאישור שלך", approved: "אושר", failed: "נכשל",
};

function Chips<T extends string | number>({ label, options, value, onChange, disabled }: {
  label: string; options: T[]; value: T | null; onChange: (v: T) => void; disabled?: boolean;
}) {
  if (!options.length) return null;
  return (
    <div>
      <div className="mb-1.5 mt-3 text-sm text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={String(o)} type="button" disabled={disabled} onClick={() => onChange(o)} aria-pressed={value === o}
            className={cn("min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50", value === o && "border-primary bg-accent font-medium")}>
            {String(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function StoryPage() {
  const [st, setSt] = useState<Story>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [models, setModels] = useState<VideoModel[]>([]);
  const [planning, setPlanning] = useState(false);
  const [seqOrder, setSeqOrder] = useState<string[]>([]);
  const stRef = useRef<Story>(EMPTY);
  const framesRef = useRef<Record<string, string>>({});
  const startingRef = useRef(false);
  const mounted = useRef(true);
  const [storageError, setStorageError] = useState(false);
  const [makingImages, setMakingImages] = useState(false);
  const imageLock = useRef(false);
  const dragScene = useRef<string | null>(null);
  const planningLock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => { const s = load(); stRef.current = s; setSt(s); setSeqOrder(s.sequenceIds); setLoaded(true); }, []);
  useEffect(() => {
    stRef.current = st;
    if (!loaded) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); setStorageError(false); } catch { setStorageError(true); }
  }, [st, loaded]);

  const patch = (p: Partial<Story>) => {
    if (!mounted.current) return;
    const next = { ...stRef.current, ...p }; stRef.current = next; setSt(next);
  };
  const patchScene = (id: string, p: Partial<Scene>) =>
    patch({ scenes: stRef.current.scenes.map((x) => x.id === id ? { ...x, ...p } : x) });

  useEffect(() => { if (loaded) patch({ sequenceIds: seqOrder }); /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [seqOrder, loaded]);

  // ---------- Models ----------
  const pickModel = (m: VideoModel, keep?: Story) => {
    const base = keep ?? stRef.current;
    patch({
      modelId: m.id,
      duration: m.supported_durations?.includes(5) ? 5 : m.supported_durations?.[0] ?? null,
      aspect: m.supported_aspect_ratios?.includes("16:9") ? "16:9" : m.supported_aspect_ratios?.includes("9:16") ? "9:16" : null,
      resolution: m.supported_resolutions?.[0] ?? null,
      audio: false,
      continuity: base.continuity && !!m.supported_frame_images?.includes("first_frame"),
    });
  };
  useEffect(() => {
    getVideoModels()
      .then((list) => {
        const sorted = [...list].sort((a, b) => (videoPricePerSecond(a) ?? 99) - (videoPricePerSecond(b) ?? 99));
        setModels(sorted);
        const cur = stRef.current;
        if (!cur.modelId && sorted[0]) pickModel(sorted[0], cur);
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "טעינת מודלי הווידאו נכשלה"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const model = useMemo(() => models.find((m) => m.id === st.modelId), [models, st.modelId]);
  const canFrame = !!model?.supported_frame_images?.includes("first_frame");
  const canLast = !!model?.supported_frame_images?.includes("last_frame");
  const pps = model ? videoPricePerSecond(model, st.resolution ?? undefined, st.audio) : null;
  const perScene = pps != null && st.duration ? pps * st.duration : null;
  const spent = st.extraSpent + st.imageSpent + st.scenes.reduce((s, x) => s + (x.cost ?? 0), 0);
  const left = st.scenes.filter((x) => x.status === "idle" || x.status === "generating").length;
  const capNum = Number(st.cap) > 0 ? Number(st.cap) : null;
  const started = st.scenes.some((x) => x.status !== "idle");
  const allDone = st.scenes.length > 0 && st.scenes.every((x) => x.status === "approved");

  // ---------- Plan the story into scenes ----------
  const plan = async () => {
    if (planningLock.current || makingImages || st.phase === "running" || st.scenes.some((x) => x.status === "generating")) return;
    const text = st.text.trim();
    if (!text) { toast.error("כתוב סיפור קודם"); return; }
    if (started && !window.confirm("לפרק מחדש? הסצנות הקיימות יוחלפו. הורד סרטונים שתרצה לשמור לפני המשך.")) return;
    planningLock.current = true;
    setPlanning(true);
    try {
      const count = st.autoCount ? autoSceneCount(text) : Math.max(3, Math.min(8, st.count));
      const board = await createStoryboard(text, st.globalStyle, count, st.duration ?? 5);
      if (!mounted.current) return;
      framesRef.current = {};
      patch({ title: board.title, globalStyle: board.global_style, scenes: board.scenes.map((scene) => ({
        id: uid(), prompt: scene.visual_prompt, narration: scene.narration, camera: scene.camera_motion,
        duration: scene.duration, status: "idle" as const,
      })), phase: "idle", extraSpent: 0, imageSpent: 0, imageCostUnknown: false });
      setSeqOrder([]);
      toast.success("הסטוריבורד מוכן לעריכה וליצירת תמונות פתיחה");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "הפירוק נכשל");
    } finally {
      planningLock.current = false;
      if (mounted.current) setPlanning(false);
    }
  };

  // A slot is reserved before POST and held until a terminal job status.
  useEffect(() => {
    if (!loaded) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const cycle = async () => {
      if (stopped) return;
      for (const scene of stRef.current.scenes.filter((x) => x.status === "generating" && x.jobId)) {
        try {
          const job = await getVideo(scene.jobId!);
          if (stopped) return;
          if (job.status === "completed") {
            const url = videoJobUrl(job);
            patchScene(scene.id, url ? { status: stRef.current.mode === "auto" ? "approved" : "review", url, expiresAt: job.expires_at, cost: job.usage?.cost ?? undefined }
              : { status: "failed", error: "הבקשה הושלמה ללא קישור לסרטון" });
          } else if (["failed", "cancelled", "expired"].includes(job.status)) {
            patchScene(scene.id, { status: "failed", error: job.error || "יצירת הסצנה נכשלה" });
          }
        } catch { /* GET only: retry later; never resubmit a video automatically. */ }
      }
      if (stRef.current.phase === "running" && !startingRef.current) {
        const current = stRef.current;
        const selected = models.find((m) => m.id === current.modelId);
        if (selected) {
          const limit = current.mode === "step" || (current.continuity && !current.charImage) ? 1 : 2;
          let slots = limit - current.scenes.filter((x) => x.status === "generating").length;
          if (current.scenes.some((x) => x.status === "review")) slots = 0;
          for (const scene of current.scenes.filter((x) => x.status === "idle")) {
            if (stopped || slots <= 0 || stRef.current.phase !== "running") break;
            const state = stRef.current;
            const index = state.scenes.findIndex((x) => x.id === scene.id);
            const prev = state.scenes[index - 1];
            if (state.continuity && !state.charImage && prev && prev.status !== "approved") {
              if (prev.status === "failed") patch({ phase: "paused" });
              break;
            }
            const price = videoPricePerSecond(selected, state.resolution ?? undefined, state.audio);
            const estimate = price == null || !state.duration ? null : price * state.duration;
            const cap = Number(state.cap) > 0 ? Number(state.cap) : null;
            const reserved = state.extraSpent + state.scenes.reduce((sum, x) => sum + (x.cost ?? x.estimate ?? 0), 0);
            if (cap != null && (estimate == null || reserved + estimate > cap)) {
              patch({ phase: "paused" }); toast.error("נעצר: המחיר לא ידוע או שהבקשה חורגת מהתקציב המשוער"); break;
            }
            startingRef.current = true;
            patchScene(scene.id, { status: "generating", jobId: undefined, error: undefined, startedAt: Date.now(), estimate: estimate ?? undefined });
            slots--;
            try {
              let frame = scene.firstFrame || (index === 0 ? state.startImage : "");
              if (state.continuity && !state.charImage && prev?.jobId) {
                frame = framesRef.current[prev.id] || await getVideoLastFrame(prev.jobId);
                framesRef.current[prev.id] = frame;
              }
              if (stopped) return;
              if (stRef.current.phase !== "running") { patchScene(scene.id, { status: "idle", estimate: undefined }); break; }
              const last = index === state.scenes.length - 1;
              const firstOK = !!selected.supported_frame_images?.includes("first_frame");
              const lastOK = !!selected.supported_frame_images?.includes("last_frame");
              const frames = [
                ...(frame && firstOK ? [{ type: "image_url" as const, image_url: { url: frame }, frame_type: "first_frame" as const }] : []),
                ...(last && state.endImage && lastOK ? [{ type: "image_url" as const, image_url: { url: state.endImage }, frame_type: "last_frame" as const }] : []),
              ];
              const job = await createVideo({ model: selected.id,
                prompt: composeScenePrompt(state.globalStyle, scene.prompt, scene.camera || "Static"),
                ...(state.duration ? { duration: state.duration } : {}),
                ...(state.aspect ? { aspect_ratio: state.aspect } : {}),
                ...(state.resolution ? { resolution: state.resolution } : {}),
                ...(selected.generate_audio ? { generate_audio: state.audio } : {}),
                ...(frames.length ? { frame_images: frames } : {}),
                ...(state.charImage && !frames.length ? { input_references: [{ type: "image_url" as const, image_url: { url: state.charImage } }] } : {}),
              });
              if (stopped) return;
              const url = videoJobUrl(job);
              patchScene(scene.id, { jobId: job.id, status: job.status === "completed" && url ? (state.mode === "auto" ? "approved" : "review") : ["failed", "expired", "cancelled"].includes(job.status) || job.status === "completed" ? "failed" : "generating", url, expiresAt: job.expires_at, cost: job.usage?.cost ?? undefined, error: job.error });
            } catch (error) {
              if (!stopped) patchScene(scene.id, { status: "failed", error: (error instanceof Error ? error.message : "יצירה נכשלה") + " — לפני ניסיון נוסף בדוק אם הבקשה נקלטה אצל הספק." });
            } finally { startingRef.current = false; }
          }
          if (!stRef.current.scenes.some((x) => x.status === "idle" || x.status === "generating")) patch({ phase: "idle" });
        }
      }
      if (!stopped) timer = setTimeout(() => { void cycle(); }, 6000);
    };
    void cycle();
    return () => { stopped = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, models]);

  const makeImages = async () => {
    if (imageLock.current || planningLock.current || stRef.current.phase === "running") return;
    if (!st.imageModel.trim()) { toast.error("הזן מזהה מודל תמונות נתמך של הספק"); return; }
    const pending = st.scenes.filter((x) => !x.firstFrame && x.status === "idle");
    if (!pending.length || !window.confirm("ליצור " + pending.length + " תמונות? זהו חיוב נפרד מתקרת הווידאו, והמחיר אינו זמין כאן.")) return;
    imageLock.current = true; setMakingImages(true);
    const snapshot = stRef.current;
    try {
      for (const scene of pending) {
        if (!mounted.current) break;
        try {
          const result = await generateImage({ model: snapshot.imageModel.trim(), prompt: composeScenePrompt(snapshot.globalStyle, scene.prompt, "Static"), ...(snapshot.aspect ? { aspect_ratio: snapshot.aspect } : {}) });
          if (!mounted.current) break;
          patch({ imageSpent: stRef.current.imageSpent + (result.cost ?? 0), imageCostUnknown: stRef.current.imageCostUnknown || result.cost == null });
          if (!result.images[0]) throw new Error("לא התקבלה תמונה");
          const response = await fetch(result.images[0]);
          if (!response.ok) throw new Error("לא ניתן לשמור את התמונה. ייתכן שהספק דורש הרשאת CORS");
          const blob = await response.blob();
          if (!blob.type.startsWith("image/")) throw new Error("הספק לא החזיר קובץ תמונה");
          const firstFrame = await shrinkImage(new File([blob], "scene-image", { type: blob.type }));
          patchScene(scene.id, { firstFrame, imageError: undefined });
        } catch (error) { patchScene(scene.id, { imageError: error instanceof Error ? error.message : "יצירת התמונה נכשלה" }); }
      }
    } finally { imageLock.current = false; if (mounted.current) setMakingImages(false); }
  };

  const reorderScene = (id: string, to: number) => {
    if (stRef.current.phase === "running" || stRef.current.scenes.some((x) => x.status !== "idle") || makingImages) return;
    const next = [...stRef.current.scenes]; const from = next.findIndex((x) => x.id === id);
    if (from < 0 || to < 0 || to >= next.length) return;
    const item = next.splice(from, 1)[0]!; next.splice(to, 0, item); patch({ scenes: next });
  };

  // ---------- Actions ----------
  const start = () => {
    if (!model || planning || makingImages) return;
    if (st.scenes.some((x) => x.firstFrame) && !canFrame) { toast.error("בחר מודל שתומך בתמונת פתיחה"); return; }
    const n = st.scenes.filter((x) => x.status === "idle").length;
    const est = perScene != null ? usd(perScene * (st.mode === "auto" ? n : 1)) : "לא ידועה";
    const msg = st.mode === "auto"
      ? `להפעיל מצב אוטומטי מלא על ${n} סצנות?\nעלות משוערת: ${est}${capNum ? ` (תקרה ${usd(capNum)})` : ""}`
      : `להתחיל? הסוכן יעצור אחרי כל סצנה.\nעלות הסצנה הראשונה: ${est}`;
    if (!window.confirm(msg)) return;
    patch({ phase: "running" });
  };
  const approve = (id: string) => { patchScene(id, { status: "approved" }); patch({ phase: "running" }); };
  const regenerate = (sc: Scene) => {
    if (!window.confirm(`לייצר את הסצנה מחדש?${perScene != null ? `\nעלות משוערת: ${usd(perScene)}` : ""}`)) return;
    setSt((s) => ({
      ...s, phase: "running", extraSpent: s.extraSpent + (sc.cost ?? sc.estimate ?? 0),
      scenes: s.scenes.map((x) => (x.id === sc.id ? { ...x, status: "idle" as const, jobId: undefined, url: undefined, cost: undefined, estimate: undefined, error: undefined } : x)),
    }));
    delete framesRef.current[sc.id];
  };
  const retry = (id: string) => { if (!window.confirm("לנסות שוב? ייתכן חיוב נוסף. בדוק קודם שהבקשה הקודמת לא נקלטה אצל הספק.")) return; const previous = stRef.current.scenes.find((x) => x.id === id); patch({ extraSpent: stRef.current.extraSpent + (previous?.cost ?? previous?.estimate ?? 0) }); patchScene(id, { status: "idle", error: undefined, jobId: undefined, cost: undefined, estimate: undefined }); patch({ phase: "running" }); };
  const setMode = (mode: "auto" | "step") => {
    patch({ mode });
    // switching to auto while a clip waits for review = approve it and carry on
    if (mode === "auto") {
      const rv = stRef.current.scenes.find((x) => x.status === "review");
      if (rv) approve(rv.id);
    }
  };
  const removeScene = (id: string) => patch({ scenes: stRef.current.scenes.filter((x) => x.id !== id) });
  const addScene = () => patch({ scenes: [...stRef.current.scenes, { id: uid(), prompt: "", status: "idle" as const }] });
  const reset = () => {
    if (!window.confirm("להתחיל מחדש? הסצנות וההתקדמות ימחקו (הסרטונים שנוצרו כבר חויבו).")) return;
    framesRef.current = {};
    setSeqOrder([]);
    const fresh = { ...EMPTY, modelId: st.modelId, duration: st.duration, aspect: st.aspect, resolution: st.resolution, mode: st.mode, cap: st.cap }; stRef.current = fresh; setSt(fresh);
  };

  // ---------- Movie (sequence of approved clips) ----------
  const approvedIds = st.scenes.filter((x) => x.status === "approved" && x.jobId && x.url).map((x) => x.id);
  useEffect(() => {
    if (!loaded) return;
    setSeqOrder((prev) => {
      const set = new Set(approvedIds);
      const kept = prev.filter((id) => set.has(id));
      return [...kept, ...approvedIds.filter((id) => !kept.includes(id))];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvedIds.join("|"), loaded]);
  const seqClips: SeqClip[] = seqOrder.flatMap((id) => {
    const sc = st.scenes.find((x) => x.id === id);
    return sc && sc.jobId && sc.url ? [{ id: sc.jobId, title: sc.prompt, url: sc.url, seconds: st.duration ?? sc.duration ?? null, narration: sc.narration }] : [];
  });
  const moveClip = (i: number, dir: -1 | 1) => setSeqOrder((p) => {
    const j = i + dir;
    if (j < 0 || j >= p.length) return p;
    const n = [...p];
    [n[i], n[j]] = [n[j]!, n[i]!];
    return n;
  });

  // ---------- Narration + music render ----------
  type Render = { status: "idle" | "working" | "done" | "failed"; step?: string; id?: string; error?: string };
  const [render, setRender] = useState<Render>({ status: "idle" });
  const [uploading, setUploading] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const aliveRef = mounted;
  const STEP_TXT: Record<string, string> = {
    starting: "מתחיל…", downloading: "מוריד את הסצנות…", joining: "מחבר את הסצנות…", narrating: "מפיק קריינות…", mixing: "מערבב קריינות, מוזיקה וסאונד…",
  };

  const suggestNarration = async () => {
    if (!st.text.trim() || !st.scenes.length) return;
    setSuggesting(true);
    try {
      const nar = await planStoryNarration(st.text, st.scenes.map((x) => x.prompt), st.duration);
      setSt((s) => ({ ...s, scenes: s.scenes.map((x, i) => ({ ...x, narration: nar[i] ?? x.narration })) }));
      toast.success("הוצעה קריינות חדשה לכל הסצנות");
    } catch (e) { toast.error(e instanceof Error ? e.message : "יצירת הקריינות נכשלה"); }
    finally { setSuggesting(false); }
  };
  const onMusic = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("audio/")) { toast.error("אפשר להעלות רק קובץ שמע"); return; }
    if (f.size > 25 * 1024 * 1024) { toast.error("הקובץ גדול מ־25MB"); return; }
    setUploading(true);
    try { const r = await uploadStoryMusic(f); patch({ musicId: r.id, musicName: f.name }); toast.success("המוזיקה הועלתה"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "ההעלאה נכשלה"); }
    finally { setUploading(false); }
  };
  const makeMovie = async () => {
    const clips = seqOrder.flatMap((id) => {
      const sc = st.scenes.find((x) => x.id === id);
      return sc && sc.jobId && sc.url ? [{ id: sc.jobId, text: (st.narrate || st.subs) ? (sc.narration ?? "").trim() : "", speak: st.narrate }] : [];
    });
    if (!clips.length) return;
    if (!clips.some((c) => c.text) && !st.musicId) { toast.error("כתוב קריינות לפחות לסצנה אחת (עם קריינות או כתוביות מסומנות), או הוסף מוזיקה"); return; }
    setRender({ status: "working", step: "starting" });
    try {
      const r = await startStoryRender({ clips, voice: st.voice, subs: st.subs, ...(st.musicId ? { musicId: st.musicId } : {}), musicVolume: st.musicVol, clipVolume: st.clipVol });
      for (;;) {
        await new Promise((res) => setTimeout(res, 3000));
        if (!aliveRef.current) return;
        const s = await getVideoMerge(r.id);
        if (s.status === "done") { setRender({ status: "done", id: r.id }); toast.success("הסרט מוכן 🎬"); return; }
        if (s.status === "failed") { setRender({ status: "failed", error: s.error || "ההפקה נכשלה" }); return; }
        setRender({ status: "working", step: s.step || "starting", id: r.id });
      }
    } catch (e) {
      setRender({ status: "failed", error: e instanceof Error ? e.message : "ההפקה נכשלה" });
    }
  };

  const running = st.phase === "running";

  return (
    <>
      <PageHeader title="סיפור לסרט" />
      <div className="flex-1 overflow-y-auto" dir="rtl">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-4 md:p-6">

          {storageError && <div role="alert" className="rounded-lg border border-destructive p-3 text-sm">השמירה המקומית נכשלה, כנראה בגלל נפח התמונות. אל תרענן לפני ייצוא גיבוי. <button type="button" onClick={() => {
            const url = URL.createObjectURL(new Blob([JSON.stringify(st)], { type: "application/json" }));
            const a = document.createElement("a"); a.href = url; a.download = "story-backup.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
          }} className="underline">הורד גיבוי פרויקט</button></div>}
          {/* ---------- 1. Story ---------- */}
          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Clapperboard className="size-5" /> הסיפור</h2>
            {st.title && <h3 className="mt-2 font-medium">{st.title}</h3>}
            <label className="mt-3 block text-sm">סגנון אחיד
              <select value={st.styleId} disabled={started || planning || makingImages} onChange={(e) => {
                const preset = STYLE_PRESETS.find((x) => x.id === e.target.value); if (preset) patch({ styleId: preset.id, globalStyle: preset.anchor });
              }} className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3">
                {STYLE_PRESETS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </label>
            <label className="mt-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={st.autoCount} disabled={started || planning} onChange={(e) => patch({ autoCount: e.target.checked })} />מספר סצנות אוטומטי (3–8)</label>
            <textarea
              disabled={planning || makingImages || running}
              value={st.text}
              onChange={(e) => patch({ text: e.target.value })}
              rows={3}
              placeholder="חתול כתום הלך וקפץ על הפח, מבהלה יצא עכבר מהפח"
              className="mt-3 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none"
            />

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                מספר סצנות
                <input type="number" min={3} max={8} value={st.count} disabled={started || st.autoCount || planning}
                  onChange={(e) => patch({ count: Math.max(3, Math.min(8, Number(e.target.value) || 3)) })}
                  className="h-11 w-20 rounded-lg border border-input bg-background px-3 text-base outline-none disabled:opacity-50" />
              </label>
              <button type="button" onClick={() => { void plan(); }} disabled={planning || makingImages || running || st.scenes.some((x) => x.status === "generating")}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
                {planning ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}
                {st.scenes.length ? "פרק מחדש" : "פרק לסצנות"}
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                { key: "startImage", title: "תמונת פתיחה (לא חובה)", ok: canFrame, note: "המודל לא תומך בתמונת פתיחה" },
                { key: "endImage", title: "תמונת סיום (לא חובה)", ok: canLast, note: "המודל לא תומך בתמונת סיום" },
                { key: "charImage", title: "דמות קבועה (לא חובה)", ok: true, note: "" },
              ] as const).map((b) => {
                const val = st[b.key];
                return (
                  <div key={b.key} className="rounded-lg border border-border p-3">
                    <div className="text-sm font-medium">{b.title}</div>
                    {val ? (
                      <div className="mt-2 flex items-center gap-3">
                        <img src={val} alt="" className="h-20 w-32 rounded-lg object-cover" />
                        {!started && (
                          <button type="button" onClick={() => patch({ [b.key]: "" })} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">הסר</button>
                        )}
                      </div>
                    ) : (
                      <label className={cn("mt-2 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm hover:bg-accent", started && "pointer-events-none opacity-50")}>
                        <ImagePlus className="size-4" /> בחר תמונה
                        <input type="file" accept="image/*" className="hidden" disabled={started}
                          onChange={(e) => {
                            const f = e.target.files?.[0]; e.target.value = "";
                            if (!f) return;
                            if (!f.type.startsWith("image/")) { toast.error("אפשר לצרף רק תמונה"); return; }
                            shrinkImage(f).then((d) => patch({ [b.key]: d })).catch((er) => toast.error(er instanceof Error ? er.message : "קריאת התמונה נכשלה"));
                          }} />
                      </label>
                    )}
                    {val && !b.ok && model && <p className="mt-1 text-xs text-red-700">{b.note}. בחר מודל אחר או שהתמונה תתעלם.</p>}
                  </div>
                );
              })}
            </div>

            <label className="mb-1.5 mt-4 block text-sm text-muted-foreground" htmlFor="story-model">מודל וידאו</label>
            <select id="story-model" value={st.modelId} disabled={started}
              onChange={(e) => { const m = models.find((x) => x.id === e.target.value); if (m) pickModel(m); }}
              className="h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none disabled:opacity-50">
              {models.map((m) => {
                const p = videoPricePerSecond(m);
                return <option key={m.id} value={m.id}>{m.name}{p != null ? ` · מ־$${p.toFixed(2)} לשנייה` : ""}</option>;
              })}
            </select>

            <Chips label="אורך סצנה (שניות)" options={model?.supported_durations ?? []} value={st.duration} onChange={(v) => patch({ duration: v })} disabled={started} />
            <Chips label="יחס מסך" options={(model?.supported_aspect_ratios ?? []).filter((x) => x === "16:9" || x === "9:16")} value={st.aspect} onChange={(v) => patch({ aspect: v })} disabled={started} />
            <Chips label="רזולוציה" options={model?.supported_resolutions ?? []} value={st.resolution} onChange={(v) => patch({ resolution: v })} disabled={started} />

            <div className="mt-3 flex flex-col gap-1">
              {model?.generate_audio && (
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={st.audio} disabled={started} onChange={(e) => patch({ audio: e.target.checked })} className="size-4" />
                  עם סאונד
                </label>
              )}
              <label className={cn("flex min-h-11 items-center gap-2 text-sm", !canFrame && "opacity-50")}>
                <input type="checkbox" checked={st.continuity && canFrame && !st.charImage} disabled={!canFrame || started || !!st.charImage} onChange={(e) => patch({ continuity: e.target.checked })} className="size-4" />
                המשכיות: הפריים האחרון של סצנה הופך לפריים הראשון של הבאה
                {!canFrame && <span className="text-xs text-muted-foreground">(המודל לא תומך)</span>}
                {st.charImage && <span className="text-xs text-muted-foreground">(כבוי כשיש דמות קבועה)</span>}
              </label>
              {st.charImage && (
                <p className="text-xs text-muted-foreground">
                  הדמות נשלחת כהפניה בכל סצנה. המודל מקבל או פריימים או הפניה, לכן בסצנה עם תמונת פתיחה או סיום ההפניה לא נשלחת. לא כל מודל תומך בהפניות, ואם הסצנה נכשלת עם שגיאה, נסה מודל אחר.
                </p>
              )}
            </div>

            <div className="mt-2 text-sm text-muted-foreground">
              עלות משוערת לסצנה: <bdi dir="ltr" className="font-medium text-foreground">{perScene != null ? usd(perScene) : "—"}</bdi>
              {perScene != null && st.scenes.length > 0 && (
                <> · לכל הסיפור: <bdi dir="ltr" className="font-medium text-foreground">{usd(perScene * st.scenes.length)}</bdi></>
              )}
            </div>
          </section>

          {/* ---------- 2. Mode ---------- */}
          <section className="grid gap-3 sm:grid-cols-2">
            {([
              { id: "auto", title: "אוטומטי מלא", desc: "מייצר את כל הסצנות ברצף ואחר כך אפשר לחבר לסרט אחד." },
              { id: "step", title: "עצירה אחרי כל סצנה", desc: "אתה העורך: צופה, מאשר, או משנה ומייצר מחדש." },
            ] as const).map((m) => (
              <button key={m.id} type="button" onClick={() => setMode(m.id)} aria-pressed={st.mode === m.id}
                className={cn("rounded-xl border bg-card p-4 text-start", st.mode === m.id ? "border-2 border-primary" : "border-border hover:bg-accent")}>
                <div className="font-medium">{m.title}</div>
                <div className="mt-1 text-sm text-muted-foreground">{m.desc}</div>
              </button>
            ))}
            {st.mode === "auto" && (
              <label className="flex items-center gap-2 text-sm text-muted-foreground sm:col-span-2">
                תקרת עלות בדולרים (לא חובה)
                <input type="number" min={0} step="0.5" inputMode="decimal" value={st.cap} placeholder="ללא"
                  onChange={(e) => patch({ cap: e.target.value })}
                  className="h-11 w-28 rounded-lg border border-input bg-background px-3 text-base outline-none" dir="ltr" />
              </label>
            )}
          </section>

          {/* ---------- 3. Scenes ---------- */}
          {st.scenes.length > 0 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">סצנות</h2>
                <span className="text-sm text-muted-foreground">
                  עלות עד כה <bdi dir="ltr" className="font-medium text-foreground">{usd(spent)}</bdi>
                  {perScene != null && left > 0 && <> · נשאר ~<bdi dir="ltr">{usd(perScene * left)}</bdi></>}
                </span>
              </div>

              <div className="mt-3 space-y-3">
                <label className="block text-sm">מזהה מודל תמונות נתמך ב־OpenRouter
                  <input dir="ltr" value={st.imageModel} disabled={makingImages || running} onChange={(e) => patch({ imageModel: e.target.value })} placeholder="מזהה מדויק מהספק" className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3" />
                </label>
                <button type="button" disabled={makingImages || planning || running || !canFrame || st.scenes.some((x) => x.status === "generating")} onClick={() => { void makeImages(); }} className="min-h-11 rounded-lg border px-3 disabled:opacity-50">{makingImages ? "מייצר תמונות…" : "ייצר תמונות פתיחה חסרות"}</button>
                <p className="text-xs text-muted-foreground">יצירת תמונות מחויבת בנפרד מתקרת הווידאו. מחיר תכנון וקריינות אינו כלול באומדן. המשכיות מפריים קודם מחייבת יצירה סדרתית וגוברת על תמונת הסצנה. לתמונות עצמאיות ועד שני סרטונים במקביל, כבה המשכיות ובחר מצב אוטומטי.</p>
                {st.imageCostUnknown && <p className="text-xs text-muted-foreground">לחלק מהתמונות לא התקבל מחיר; הסכום המוצג חלקי.</p>}
                <progress value={st.scenes.filter((x) => x.status === "approved" || x.status === "review").length} max={st.scenes.length} className="w-full" aria-label="התקדמות יצירת סרטונים" />
                <p className="text-sm">{st.scenes.filter((x) => x.status === "approved" || x.status === "review").length} מתוך {st.scenes.length} מוכנות · {st.scenes.filter((x) => x.status === "failed").length} שגיאות</p>
              </div>
              <div className="mt-3 flex flex-col gap-3">
                {st.scenes.map((sc, i) => (
                  <div key={sc.id} draggable={!started && !running && !makingImages} onDragStart={() => { dragScene.current = sc.id; }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (dragScene.current) reorderScene(dragScene.current, i); dragScene.current = null; }} className={cn("rounded-lg border p-3", sc.status === "review" ? "border-2 border-primary" : "border-border", sc.status === "idle" && "border-dashed")}>
                    <div className="flex items-center gap-2">
                      <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs",
                        sc.status === "approved" ? "bg-green-100 text-green-800" : sc.status === "failed" ? "bg-red-100 text-red-800" : "bg-accent")}>
                        {sc.status === "approved" ? <Check className="size-3.5" /> : sc.status === "generating" ? <Loader2 className="size-3.5 animate-spin" /> : i + 1}
                      </span>
                      <span className="flex-1 text-sm font-medium">סצנה {i + 1}</span>
                      <span className={cn("text-xs", sc.status === "review" ? "text-primary" : "text-muted-foreground")}>
                        {STATUS_TXT[sc.status]}{sc.cost != null && <> · <bdi dir="ltr">{usd(sc.cost)}</bdi></>}
                      </span>
                      {sc.status === "idle" && (
                        <button type="button" disabled={running || makingImages} onClick={() => removeScene(sc.id)} aria-label="מחק סצנה" className="grid size-11 place-items-center rounded-lg text-muted-foreground hover:bg-accent"><Trash2 className="size-4" /></button>
                      )}
                    </div>

                    {!started && <div className="mt-2 flex gap-2">
                      <button type="button" disabled={i === 0 || makingImages} onClick={() => reorderScene(sc.id, i - 1)} className="min-h-11 rounded-lg border px-3">הזז מעלה</button>
                      <button type="button" disabled={i === st.scenes.length - 1 || makingImages} onClick={() => reorderScene(sc.id, i + 1)} className="min-h-11 rounded-lg border px-3">הזז מטה</button>
                    </div>}
                    {sc.firstFrame && <img src={sc.firstFrame} alt={"תמונת פתיחה לסצנה " + (i + 1)} className="mt-2 max-h-64 w-full rounded-lg object-contain" />}
                    {sc.imageError && <p role="alert" className="text-sm text-destructive">{sc.imageError}</p>}
                    <label className="mt-2 block text-sm">תנועת מצלמה
                      <select value={sc.camera || "Static"} disabled={sc.status === "generating" || sc.status === "approved" || makingImages} onChange={(e) => patchScene(sc.id, { camera: e.target.value })} className="min-h-11 rounded-lg border bg-background px-3">
                        {["Pan", "Zoom", "Dolly", "Static"].map((camera) => <option key={camera}>{camera}</option>)}
                      </select>
                    </label>
                    <textarea
                      value={sc.prompt}
                      onChange={(e) => patchScene(sc.id, { prompt: e.target.value, firstFrame: undefined })}
                      disabled={sc.status === "generating" || sc.status === "approved" || makingImages}
                      rows={2}
                      dir="ltr"
                      className="mt-2 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none disabled:opacity-60"
                    />

                    <textarea
                      value={sc.narration ?? ""}
                      onChange={(e) => patchScene(sc.id, { narration: e.target.value })}
                      rows={1}
                      dir="rtl"
                      placeholder="קריינות בעברית לסצנה (לא חובה)"
                      className="mt-2 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none"
                    />

                    {(sc.status === "review" || sc.status === "approved") && sc.url && (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <video src={sc.url} controls playsInline className="mt-2 max-h-72 w-full rounded-lg bg-black" />
                    )}
                    {sc.status === "failed" && (
                      <div className="mt-2 flex items-start gap-2 text-sm text-red-700"><AlertCircle className="mt-0.5 size-4 shrink-0" /> {sc.error || "הסצנה נכשלה"}</div>
                    )}

                    {sc.status === "review" && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => approve(sc.id)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                          <Check className="size-4" /> אשר והמשך
                        </button>
                        <button type="button" disabled={running || makingImages} onClick={() => regenerate(sc)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                          <RefreshCw className="size-4" /> ייצר מחדש עם הפרומפט
                        </button>
                      </div>
                    )}
                    {sc.status === "failed" && (
                      <button type="button" disabled={running || makingImages} onClick={() => retry(sc.id)} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                        <RefreshCw className="size-4" /> נסה שוב
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!started && (
                  <button type="button" disabled={makingImages || st.scenes.length >= 8} onClick={addScene} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent">
                    <Plus className="size-4" /> הוסף סצנה
                  </button>
                )}
                {!allDone && !running && (
                  <button type="button" onClick={start} disabled={makingImages || planning || !model || st.scenes.some((x) => !x.prompt.trim() && x.status === "idle")}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
                    <Play className="size-4" /> {started ? "המשך" : "התחל"}
                  </button>
                )}
                {running && (
                  <button type="button" onClick={() => patch({ phase: "paused" })} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                    <Pause className="size-4" /> עצור אחרי הסצנה הנוכחית
                  </button>
                )}
                <button type="button" onClick={reset} disabled={running || makingImages || planning || st.scenes.some((x) => x.status === "generating")} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">
                  התחל מחדש
                </button>
              </div>
              {allDone && <p className="mt-3 text-sm text-green-700">כל הסצנות מוכנות. אפשר לחבר לסרט אחד למטה.</p>}
              <p className="mt-2 text-xs text-muted-foreground">הקישורים לסרטונים פגי תוקף אחרי זמן קצר, אז כדאי לחבר ולהוריד את הסרט מיד.</p>
            </section>
          )}

          {/* ---------- 4. Movie ---------- */}
          {seqClips.length >= 1 && (
            <SequenceBuilder clips={seqClips} onMove={moveClip} onRemove={(jobId) => {
              const sc = st.scenes.find((x) => x.jobId === jobId);
              if (sc) setSeqOrder((p) => p.filter((x) => x !== sc.id));
            }} onClear={() => setSeqOrder([])} />
          )}

          {/* ---------- 5. Narration + music ---------- */}
          {seqClips.length >= 1 && (
            <section className="rounded-xl border border-border bg-card p-4">
              <h2 className="flex items-center gap-2 text-lg font-semibold"><Music className="size-5" /> קריינות ומוזיקה</h2>
              <p className="mt-1 text-sm text-muted-foreground">הקריינות נכתבת בכל סצנה למעלה. כאן בוחרים קול ומוזיקה ומפיקים סרט אחד.</p>

              <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={st.narrate} onChange={(e) => patch({ narrate: e.target.checked })} className="size-4" />
                קריינות בעברית
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={st.subs} onChange={(e) => patch({ subs: e.target.checked })} className="size-4" />
                כתוביות בעברית (מהטקסט של הקריינות, נצרבות בסרט)
              </label>
              {st.narrate && (
                <div className="flex flex-wrap items-center gap-2">
                  <select value={st.voice} onChange={(e) => patch({ voice: e.target.value })} aria-label="קול"
                    className="h-11 rounded-lg border border-input bg-background px-3 text-base outline-none">
                    {STORY_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select>
                  <button type="button" onClick={() => { void suggestNarration(); }} disabled={suggesting}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-60">
                    {suggesting ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} הצע קריינות מחדש
                  </button>
                </div>
              )}

              <div className="mt-3 text-sm text-muted-foreground">מוזיקת רקע</div>
              {st.musicId ? (
                <div className="mt-1 flex items-center gap-2">
                  <span className="flex-1 truncate text-sm" dir="ltr">{st.musicName || "קובץ מוזיקה"}</span>
                  <button type="button" onClick={() => patch({ musicId: "", musicName: "" })} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-accent">הסר</button>
                </div>
              ) : (
                <label className="mt-1 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm hover:bg-accent">
                  {uploading ? <Loader2 className="size-4 animate-spin" /> : <Music className="size-4" />} {uploading ? "מעלה…" : "העלה קובץ מוזיקה (mp3)"}
                  <input type="file" accept="audio/*" className="hidden" disabled={uploading}
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onMusic(f); }} />
                </label>
              )}
              {st.musicId && (
                <label className="mt-2 flex items-center gap-3 text-sm text-muted-foreground">
                  עוצמת מוזיקה
                  <input type="range" min={0} max={100} step={5} value={st.musicVol} onChange={(e) => patch({ musicVol: Number(e.target.value) })} className="flex-1" />
                  <bdi dir="ltr" className="w-10 text-foreground">{st.musicVol}%</bdi>
                </label>
              )}
              <label className="mt-2 flex items-center gap-3 text-sm text-muted-foreground">
                סאונד מקורי של הסרטונים
                <input type="range" min={0} max={100} step={5} value={st.clipVol} onChange={(e) => patch({ clipVol: Number(e.target.value) })} className="flex-1" />
                <bdi dir="ltr" className="w-10 text-foreground">{st.clipVol}%</bdi>
              </label>
              {st.musicId && st.narrate && <p className="mt-2 text-xs text-muted-foreground">המוזיקה יורדת בעוצמה אוטומטית בזמן שהקריין מדבר.</p>}

              <button type="button" onClick={() => { void makeMovie(); }} disabled={render.status === "working"}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60">
                {render.status === "working" ? <Loader2 className="size-4 animate-spin" /> : <Clapperboard className="size-4" />}
                {render.status === "working" ? (STEP_TXT[render.step ?? "starting"] ?? "מפיק…") : "הפק סרט עם קריינות ומוזיקה"}
              </button>
              {render.status === "failed" && (
                <div className="mt-2 flex items-start gap-2 text-sm text-red-700"><AlertCircle className="mt-0.5 size-4 shrink-0" /> {render.error}</div>
              )}
              {render.status === "done" && render.id && (
                <div className="mt-3">
                  {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                  <video src={videoMergeFileUrl(render.id)} controls playsInline className="max-h-80 w-full rounded-lg bg-black" />
                  <a href={videoMergeFileUrl(render.id)} download className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-accent">
                    <Download className="size-4" /> הורד את הסרט
                  </a>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
