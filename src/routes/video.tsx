import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, Clapperboard, Download, ImagePlus, Loader2, Trash2, X } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { SequenceBuilder, type SeqClip } from "@/components/app/SequenceBuilder";
import { createVideo, getVideo, getVideoModels, getVideoLastFrame, videoJobUrl, videoPricePerSecond, type VideoJob, type VideoModel, type VideoStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/video")({
  head: () => ({
    meta: [
      { title: "סרטונים · Michael AI" },
      { name: "description", content: "יצירת סרטונים עם מודלי וידאו דרך OpenRouter" },
    ],
  }),
  component: VideoPage,
});

// ---------- Saved jobs (this browser only) ----------
const STORE_KEY = "michael-ai-videos";
type SavedVideo = {
  id: string;
  model: string;
  modelName: string;
  prompt: string;
  duration: number | null;
  aspect: string;
  resolution: string;
  audio: boolean;
  withImage: boolean;
  createdAt: number;
  status: VideoStatus;
  estimate: number | null;
  url?: string | undefined;
  expiresAt?: number | undefined;
  cost?: number | null | undefined;
  error?: string | undefined;
};
function loadVideos(): SavedVideo[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function saveVideos(v: SavedVideo[]) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(v.slice(0, 100))); } catch { /* storage full */ }
}

const ACTIVE: VideoStatus[] = ["pending", "in_progress"];
const STATUS_TXT: Record<VideoStatus, string> = {
  pending: "בתור", in_progress: "בתהליך", completed: "מוכן", failed: "נכשל", cancelled: "בוטל", expired: "פג תוקף",
};
const usd = (n: number) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;
const elapsed = (from: number, now: number) => {
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const minPrice = (m: VideoModel) => videoPricePerSecond(m);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const PROMPT_FIELDS = [
  { key: "subject", label: "נושא", placeholder: "למשל: רחפן מעל חוף תל אביב" },
  { key: "action", label: "פעולה", placeholder: "למשל: טס קדימה לאורך קו החוף" },
  { key: "environment", label: "סביבה", placeholder: "למשל: ים רגוע בשעת שקיעה" },
  { key: "style", label: "סגנון חזותי", placeholder: "למשל: צילום קולנועי מציאותי" },
  { key: "lighting", label: "תאורה", placeholder: "למשל: אור זהוב ורך" },
  { key: "camera", label: "תנועת מצלמה", placeholder: "למשל: תנועה איטית ויציבה" },
] as const;

type PromptField = (typeof PROMPT_FIELDS)[number]["key"];
type PromptParts = Record<PromptField, string>;

function jobToSaved(j: VideoJob): Partial<SavedVideo> {
  return {
    status: j.status,
    url: videoJobUrl(j),
    expiresAt: j.expires_at,
    cost: j.usage?.cost ?? undefined,
    error: j.error,
  };
}

function Chips<T extends string | number>({ label, options, value, onChange, fmt }: {
  label: string; options: T[]; value: T | null; onChange: (v: T) => void; fmt?: (v: T) => string;
}) {
  if (!options.length) return null;
  return (
    <div>
      <div className="mb-1.5 mt-4 text-sm text-muted-foreground">{label}</div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={String(o)}
            type="button"
            onClick={() => onChange(o)}
            aria-pressed={value === o}
            className={cn(
              "min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent",
              value === o && "border-primary bg-accent font-medium",
            )}
          >
            {fmt ? fmt(o) : String(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function VideoPage() {
  const [models, setModels] = useState<VideoModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelId, setModelId] = useState("");
  const [prompt, setPrompt] = useState("");

  const [showPromptBuilder, setShowPromptBuilder] = useState(false);
  const [promptParts, setPromptParts] = useState<PromptParts>({
    subject: "", action: "", environment: "", style: "", lighting: "", camera: "",
  });

  const buildPrompt = () => {
    const text = PROMPT_FIELDS
      .map(({ key, label }) => {
        const value = promptParts[key].trim();
        return value ? `${label}: ${value}` : "";
      })
      .filter(Boolean)
      .join(". ");
    if (!text) {
      toast.error("מלא לפחות שדה אחד לבניית התיאור");
      return;
    }
    if (prompt.trim() && !window.confirm("להחליף את התיאור הקיים בתיאור מהשדות?")) return;
    setPrompt(text);
    toast.success("התיאור הורכב — אפשר לערוך אותו לפני היצירה");
  };
  const [duration, setDuration] = useState<number | null>(null);
  const [aspect, setAspect] = useState<string | null>(null);
  const [resolution, setResolution] = useState<string | null>(null);
  const [audio, setAudio] = useState(false);
  const [image, setImage] = useState<{ name: string; dataUrl: string } | null>(null);
  const [preparingExtension, setPreparingExtension] = useState<string | null>(null);
  const [extensionSource, setExtensionSource] = useState<string | null>(null);
  const extensionLock = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [videos, setVideos] = useState<SavedVideo[]>([]);
  const [now, setNow] = useState(Date.now());
  // clips picked for the sequence builder, in the order they were picked
  const [picked, setPicked] = useState<string[]>([]);
  const videosRef = useRef<SavedVideo[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { videosRef.current = videos; }, [videos]);
  // Restore saved jobs before looking for missing or expired playback links.
  useEffect(() => {
    let stopped = false;
    const saved = loadVideos();
    videosRef.current = saved;
    setVideos(saved);
    const backfill = saved.filter(
      (v) => v.status === "completed" && (!v.url || (v.expiresAt != null && v.expiresAt * 1000 < Date.now())),
    );
    for (const v of backfill) {
      getVideo(v.id)
        .then((j) => { if (!stopped && videoJobUrl(j)) update(v.id, jobToSaved(j)); })
        .catch(() => { /* server unreachable — stays without a player */ });
    }
    return () => { stopped = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    getVideoModels()
      .then((list) => {
        const sorted = [...list].sort((a, b) => (minPrice(a) ?? 99) - (minPrice(b) ?? 99));
        setModels(sorted);
        if (sorted[0]) setModelId((cur) => cur || sorted[0]!.id);
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "טעינת מודלי הווידאו נכשלה"))
      .finally(() => setLoadingModels(false));
  }, []);

  const model = useMemo(() => models.find((m) => m.id === modelId), [models, modelId]);

  // Reset options to what the selected model supports
  useEffect(() => {
    if (!model) return;
    setDuration(model.supported_durations?.[0] ?? null);
    setAspect(model.supported_aspect_ratios?.[0] ?? null);
    setResolution(model.supported_resolutions?.[0] ?? null);
    setAudio(false);
    if (!model.supported_frame_images?.includes("first_frame")) { setImage(null); setExtensionSource(null); }
  }, [model]);

  const pps = model ? videoPricePerSecond(model, resolution ?? undefined, audio) : null;
  const estimate = pps != null && duration ? pps * duration : null;
  const totalSpent = videos.reduce((s, v) => s + (typeof v.cost === "number" ? v.cost : 0), 0);
  const anyActive = videos.some((v) => ACTIVE.includes(v.status));

  const isUsable = (v: SavedVideo) => v.status === "completed" && !!v.url && !(v.expiresAt != null && v.expiresAt * 1000 < now);
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  useEffect(() => { setPicked((p) => p.filter((id) => videos.some((v) => v.id === id))); }, [videos]);
  const seqClips: SeqClip[] = picked.flatMap((id) => {
    const v = videos.find((x) => x.id === id);
    return v && v.url ? [{ id: v.id, title: v.prompt || (v.withImage ? "סרטון מתמונה" : "סרטון"), url: v.url, seconds: v.duration }] : [];
  });
  const moveClip = (i: number, dir: -1 | 1) => setPicked((p) => {
    const j = i + dir;
    if (j < 0 || j >= p.length) return p;
    const n = [...p];
    [n[i], n[j]] = [n[j]!, n[i]!];
    return n;
  });

  const update = (id: string, patch: Partial<SavedVideo>) => {
    setVideos((p) => {
      const n = p.map((v) => (v.id === id ? { ...v, ...patch } : v));
      saveVideos(n);
      return n;
    });
  };

  // Poll running jobs every 6s
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      for (const v of videosRef.current.filter((x) => ACTIVE.includes(x.status))) {
        if (stopped) return;
        try {
          const j = await getVideo(v.id);
          update(v.id, jobToSaved(j));
          if (j.status === "completed") toast.success("הסרטון מוכן 🎬");
          if (j.status === "failed") toast.error(`הסרטון נכשל${j.error ? `: ${j.error}` : ""}`);
        } catch { /* try again next tick */ }
      }
    };
    void tick();
    const t = setInterval(() => { void tick(); }, 6000);
    return () => { stopped = true; clearInterval(t); };
  }, []);

  // Elapsed-time clock while something is running
  useEffect(() => {
    if (!anyActive) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anyActive]);

  const onImage = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) { toast.error("אפשר לצרף רק תמונה"); return; }
    if (f.size > MAX_IMAGE_BYTES) { toast.error("התמונה גדולה מ־5MB"); return; }
    const r = new FileReader();
    r.onload = () => { setImage({ name: f.name, dataUrl: String(r.result) }); setExtensionSource(null); };
    r.onerror = () => toast.error("קריאת התמונה נכשלה");
    r.readAsDataURL(f);
  };

  const submit = async () => {
    if (!model || submitting || extensionLock.current) return;
    const p = prompt.trim();
    if (extensionSource && !p) { toast.error("כתוב מה יקרה בהמשך הסרטון"); return; }
    if (!p && !image) { toast.error("כתוב תיאור לסרטון"); return; }
    const estTxt = estimate != null ? usd(estimate) : "לא ידועה";
    if (!window.confirm(`ליצור סרטון עם ${model.name}?\nעלות משוערת: ${estTxt}`)) return;
    setSubmitting(true);
    try {
      const job = await createVideo({
        model: model.id,
        ...(p ? { prompt: p } : {}),
        ...(duration ? { duration } : {}),
        ...(aspect ? { aspect_ratio: aspect } : {}),
        ...(resolution ? { resolution } : {}),
        ...(model.generate_audio ? { generate_audio: audio } : {}),
        ...(image ? { frame_images: [{ type: "image_url" as const, image_url: { url: image.dataUrl }, frame_type: "first_frame" as const }] } : {}),
      });
      const v: SavedVideo = {
        id: job.id, model: model.id, modelName: model.name, prompt: p, duration, aspect: aspect ?? "", resolution: resolution ?? "",
        audio: !!(model.generate_audio && audio), withImage: !!image, createdAt: Date.now(), status: job.status, estimate,
      };
      setVideos((prev) => { const n = [v, ...prev]; saveVideos(n); return n; });
      toast.success("הסרטון בתהליך — בדרך כלל לוקח 1–5 דקות");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "יצירת הסרטון נכשלה");
    } finally {
      setSubmitting(false);
    }
  };

  const prepareExtension = async (source: SavedVideo, automatic = false) => {
    if (extensionLock.current || submitting) return;
    const target = model?.supported_frame_images?.includes("first_frame")
      ? model
      : models.find((candidate) => candidate.id === source.model && candidate.supported_frame_images?.includes("first_frame"))
        ?? models.find((candidate) => candidate.supported_frame_images?.includes("first_frame"));
    if (!target) {
      toast.error("לא נמצא מודל שתומך בתמונת פתיחה");
      return;
    }
    extensionLock.current = true;
    setPreparingExtension(source.id);
    try {
      const dataUrl = await getVideoLastFrame(source.id);
      if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/") || !dataUrl.includes(";base64,")) {
        throw new Error("השרת לא החזיר תמונת פריים תקינה");
      }
      const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const bytes = Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
      if (bytes > MAX_IMAGE_BYTES) throw new Error("תמונת הפריים גדולה מ־5MB");
      setModelId(target.id);
      setImage({ name: "הפריים האחרון של הסרטון", dataUrl });
      setPrompt(automatic ? [
        "Continue naturally from the supplied starting frame, which is the final frame of the previous clip.",
        source.prompt.trim() ? `Previous clip description (context only; do not restart or replay it): ${source.prompt.trim()}` : "",
        "Show the next small, plausible moment in the same scene. Preserve the visible characters, clothing, objects, setting, lighting and visual style.",
        "Start exactly from the supplied frame. Avoid a new establishing shot, sudden cuts, scene changes or introducing new characters. Keep movement smooth and physically plausible.",
        "The original motion and audio are not supplied; do not assume an exact match to them. Do not add on-screen text.",
      ].filter(Boolean).join("\n\n") : "");
      setShowPromptBuilder(false);
      setExtensionSource(source.id);
      toast.success(automatic ? "תיאור המשך אוטומטי הוכן. בדוק אותו ואת ההגדרות ולחץ על צור סרטון" : "הפריים נטען. כתוב מה יקרה בהמשך ובדוק את ההגדרות לפני יצירה");
      document.getElementById("video-prompt")?.focus();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "חילוץ הפריים האחרון נכשל");
    } finally {
      extensionLock.current = false;
      setPreparingExtension(null);
    }
  };
  const remove = (id: string) => {
    if (!window.confirm("להסיר את הסרטון מהרשימה?")) return;
    setVideos((p) => { const n = p.filter((v) => v.id !== id); saveVideos(n); return n; });
  };

  return (
    <>
      <PageHeader title="סרטונים" />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-6xl gap-4 p-4 md:p-6 lg:grid-cols-2">
          {/* ---------- New video ---------- */}
          <section className="h-fit rounded-xl border border-border bg-card p-4">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><Clapperboard className="size-5" /> סרטון חדש</h2>

            <div className="mt-4" dir="rtl">
              <button
                type="button"
                aria-expanded={showPromptBuilder}
                aria-controls="video-prompt-builder"
                onClick={() => setShowPromptBuilder((value) => !value)}
                className="min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent"
              >
                {showPromptBuilder ? "סגור בניית תיאור" : "בנה תיאור בעזרת שדות"}
              </button>
              <div id="video-prompt-builder" hidden={!showPromptBuilder}>
                <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
                  <p className="mb-3 text-sm text-muted-foreground">
                    מלא את השדות הרצויים. אפשר להשאיר שדות ריקים.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {PROMPT_FIELDS.map(({ key, label, placeholder }) => (
                      <div key={key}>
                        <label htmlFor={`video-part-${key}`} className="mb-1 block text-sm">
                          {label}
                        </label>
                        <input
                          id={`video-part-${key}`}
                          type="text"
                          value={promptParts[key]}
                          placeholder={placeholder}
                          onChange={(event) => setPromptParts((current) => ({
                            ...current, [key]: event.target.value,
                          }))}
                          className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={buildPrompt}
                    className="mt-3 min-h-11 rounded-lg border border-border bg-background px-4 text-sm hover:bg-accent"
                  >
                    הרכב תיאור בשדה למטה
                  </button>
                  <p className="mt-2 text-xs text-muted-foreground">
                    הכפתור מכין טקסט בלבד. ליצירת הסרטון לחץ על ״צור סרטון״.
                  </p>
                </div>
              </div>
            </div>

            {extensionSource && image && (
              <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3 text-sm" role="status">
                <p className="font-medium">המשך מהפריים האחרון</p>
                <p className="mt-1 text-muted-foreground">
                  כתוב מה יקרה בהמשך. ייווצר קטע חדש בתשלום לפי ההגדרות שבחרת.
                  התנועה והקול עשויים להשתנות. לאחר היצירה אפשר לסמן את המקור ואת ההמשך ולחבר לרצף.
                </p>
                <button type="button" onClick={() => { setImage(null); setExtensionSource(null); }}
                  className="mt-2 min-h-11 rounded-lg border border-border px-3 hover:bg-accent">
                  בטל שימוש בפריים
                </button>
              </div>
            )}
            <label className="mb-1.5 mt-4 block text-sm text-muted-foreground" htmlFor="video-prompt">תיאור</label>
            <textarea
              id="video-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder="רחפן טס מעל חוף תל אביב בשקיעה, תנועת מצלמה איטית"
              className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-base outline-none"
            />

            <label className="mb-1.5 mt-4 block text-sm text-muted-foreground" htmlFor="video-model">מודל</label>
            <select
              id="video-model"
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              disabled={loadingModels}
              className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base"
            >
              {loadingModels && <option>טוען מודלים…</option>}
              {models.map((m) => {
                const p = minPrice(m);
                return <option key={m.id} value={m.id}>{m.name}{p != null ? ` · מ־$${p.toFixed(3)}/שנ׳` : ""}</option>;
              })}
            </select>
            {model?.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{model.description}</p>}

            {model && (
              <>
                {!!model.supported_durations?.length && (
                  <div className="mt-4">
                    <label htmlFor="video-duration" className="mb-1.5 block text-sm text-muted-foreground">
                      משך הסרטון
                    </label>
                    <select
                      id="video-duration"
                      value={duration ?? ""}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        if (model.supported_durations?.includes(next)) setDuration(next);
                      }}
                      className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base"
                      dir="rtl"
                    >
                      {duration == null && <option value="" disabled>בחר משך</option>}
                      {model.supported_durations.map((seconds) => (
                        <option key={seconds} value={seconds}>{seconds} שניות</option>
                      ))}
                    </select>
                  </div>
                )}
                <Chips label="יחס" options={model.supported_aspect_ratios ?? []} value={aspect} onChange={setAspect} />
                <Chips label="רזולוציה" options={model.supported_resolutions ?? []} value={resolution} onChange={setResolution} />

                <div className="mb-1.5 mt-4 text-sm text-muted-foreground">אפשרויות</div>
                <div className="flex flex-wrap gap-2">
                  {model.generate_audio && (
                    <button type="button" aria-pressed={audio} onClick={() => setAudio(!audio)}
                      className={cn("min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent", audio && "border-primary bg-accent font-medium")}>
                      🔊 עם קול
                    </button>
                  )}
                  {model.supported_frame_images?.includes("first_frame") && (
                    image ? (
                      <span className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-muted ps-2 text-sm">
                        <img src={image.dataUrl} alt="" className="size-8 rounded object-cover" />
                        <span className="max-w-32 truncate">{image.name}</span>
                        <button type="button" aria-label="הסר תמונה" onClick={() => { setImage(null); setExtensionSource(null); }} className="grid size-11 place-items-center"><X className="size-4" /></button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => fileRef.current?.click()} className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-accent">
                        <ImagePlus className="size-4" /> תמונת פתיחה
                      </button>
                    )
                  )}
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { onImage(e.target.files?.[0]); e.target.value = ""; }} />
                </div>
              </>
            )}

            <div className="mt-5 flex items-center gap-3">
              <div className="flex-1 text-sm text-muted-foreground">
                עלות משוערת: <bdi dir="ltr" className="font-medium text-foreground">{estimate != null ? usd(estimate) : "—"}</bdi>
              </div>
              <button
                type="button"
                onClick={() => { void submit(); }}
                disabled={!model || submitting || preparingExtension !== null}
                className="flex min-h-11 items-center gap-2 rounded-lg bg-send px-5 font-medium text-send-foreground disabled:opacity-50"
              >
                {submitting && <Loader2 className="size-4 animate-spin" />} צור סרטון
              </button>
            </div>
          </section>

          {picked.length > 0 && (
            <SequenceBuilder clips={seqClips} onMove={moveClip} onRemove={(id) => setPicked((p) => p.filter((x) => x !== id))} onClear={() => setPicked([])} />
          )}

          {/* ---------- My videos ---------- */}
          <section className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2">
              <h2 className="flex-1 text-lg font-semibold">הסרטונים שלי</h2>
              {totalSpent > 0 && <span className="text-xs text-muted-foreground">סה״כ: <bdi dir="ltr">{usd(totalSpent)}</bdi></span>}
            </div>
            {videos.length === 0 && <p className="mt-4 text-sm text-muted-foreground">עוד לא יצרת סרטונים. כתוב תיאור ולחץ "צור סרטון".</p>}
            <ul className="mt-2 divide-y divide-border">
              {videos.map((v) => {
                const expired = v.expiresAt != null && v.expiresAt * 1000 < now;
                return (
                  <li key={v.id} className="py-3">
                    {v.status === "completed" && v.url && !expired && (
                      <video src={v.url} controls preload="metadata" className="mb-2 w-full rounded-lg bg-black" />
                    )}
                    {isUsable(v) && (
                      <div className="mb-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={preparingExtension !== null || submitting || loadingModels}
                        onClick={() => { void prepareExtension(v); }}
                        className="mb-2 flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50"
                      >
                        {preparingExtension === v.id && <Loader2 className="size-4 animate-spin" />}
                        {preparingExtension === v.id ? "מחלץ פריים אחרון…" : "המשך מהפריים האחרון"}
                      </button>
                      <button
                        type="button"
                        disabled={preparingExtension !== null || submitting || loadingModels}
                        onClick={() => { void prepareExtension(v, true); }}
                        className="mb-2 min-h-11 rounded-lg border border-border px-3 text-sm hover:bg-accent disabled:opacity-50"
                      >
                        המשך אוטומטי
                      </button>
                      </div>
                    )} 
                    <div className="flex items-start gap-2">
                      {isUsable(v) && (
                        <label className="grid size-11 shrink-0 cursor-pointer place-items-center" title="הוסף לרצף">
                          <input type="checkbox" checked={picked.includes(v.id)} onChange={() => togglePick(v.id)} aria-label="הוסף לרצף" className="size-5 accent-primary" />
                        </label>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm">{v.prompt || (v.withImage ? "סרטון מתמונה" : "—")}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                          <span>{v.modelName}</span>
                          {v.duration && <span>· {v.duration} שנ׳</span>}
                          {v.aspect && <span>· {v.aspect}</span>}
                          {typeof v.cost === "number" ? <span>· <bdi dir="ltr">{usd(v.cost)}</bdi></span>
                            : v.estimate != null ? <span>· ~<bdi dir="ltr">{usd(v.estimate)}</bdi></span> : null}
                          <span>·</span>
                          {ACTIVE.includes(v.status) ? (
                            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <Loader2 className="size-3 animate-spin" /> {STATUS_TXT[v.status]}… {elapsed(v.createdAt, now)}
                            </span>
                          ) : v.status === "completed" ? (
                            <span className={expired ? "text-muted-foreground" : "text-emerald-600 dark:text-emerald-400"}>
                              {expired ? "הקישור פג" : STATUS_TXT.completed}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-destructive"><AlertCircle className="size-3" /> {STATUS_TXT[v.status]}</span>
                          )}
                        </div>
                        {v.error && <div className="mt-0.5 text-xs text-destructive">{v.error}</div>}
                      </div>
                      {v.status === "completed" && v.url && !expired && (
                        <a href={v.url} download target="_blank" rel="noopener" aria-label="הורד סרטון" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent">
                          <Download className="size-4" />
                        </a>
                      )}
                      <button type="button" onClick={() => remove(v.id)} aria-label="הסר מהרשימה" className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {videos.some((v) => v.status === "completed") && (
              <p className="mt-2 text-xs text-muted-foreground">קישורי הסרטונים זמניים — הורד סרטון שאתה רוצה לשמור. סמן כמה סרטונים (✓) כדי לחבר אותם לסרט אחד.</p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
