// Video Studio client: one image + one audio file -> music clip (server routes /api/videos/*).
// Contract: VIDEO_STUDIO_API.md. The money rules live on the server; this client only follows them:
// - files go up as raw bytes and are referenced by upload_id (never by URL or path);
// - a job is created with an idempotency key and comes back as a server-side quote (no charge);
// - only confirmStudioJob() can cost money, it sends the exact estimate the user saw, and it is never retried here.
// In Lovable preview (isMockMode) everything below is simulated in memory: no network call, no charge.
import { useEffect, useRef, useState } from "react";
import { AudioLines, Download, FileUp, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DEFAULT_AUDIO_SETTINGS, sampleBeatCuts, validateAudioDemo, validateAudioFile, type AudioSettings, type AudioTool } from "@/lib/videoAudio";
import { audioDemo, audioMoods, audioTools } from "@/mocks/videoAudio";
import { LipSyncStudio } from "@/components/app/LipSyncStudio";
import { ApiError, DEMO_VIDEO_URL, isMockMode, type VideoModel } from "@/lib/api";

export type StudioStatus =
  | "awaiting_confirmation" | "submitting" | "processing" | "saving"
  | "completed" | "failed" | "uncertain" | "cancelled" | "quote_expired";

/** Statuses that will not change any more. */
export const FINAL_STATUSES: ReadonlySet<StudioStatus> = new Set(["completed", "failed", "uncertain", "cancelled", "quote_expired"]);
/** Statuses the server is still working on (the UI polls these). */
export const RUNNING_STATUSES: ReadonlySet<StudioStatus> = new Set(["submitting", "processing", "saving"]);

export const STUDIO_STATUS_LABEL: Record<StudioStatus, string> = {
  awaiting_confirmation: "ממתין לאישור",
  submitting: "נשלח לספק",
  processing: "בעיבוד",
  saving: "שומר את הסרטון",
  completed: "הושלם",
  failed: "נכשל",
  uncertain: "לא ודאי",
  cancelled: "בוטל",
  quote_expired: "הצעת המחיר פגה",
};

export interface StudioModel {
  id: string; name: string; driven_by: string; resolutions: string[];
  price_per_second_usd: Record<string, number>; supports_aspect_ratio: boolean; min_seconds: number; max_seconds: number;
}
export interface StudioInfo {
  models: StudioModel[];
  defaults: { model: string; resolution: string; trial_seconds: number };
  caps_usd: { trial: number; full: number };
  limits: { audio_types: string[]; image_types: string[]; max_audio_bytes: number; max_image_bytes: number };
  generation_enabled: boolean;
  prices_fetched_at: string;
  prices_stale: boolean;
}
export interface StudioUpload { upload_id: string; kind: "audio" | "image"; bytes: number; duration_seconds: number | null; expires_at: string }
export interface StudioUsage { currency: "USD"; estimated_cost: number; actual_cost: number | null; actual_cost_verified: boolean; cap: number }
export interface StudioJob {
  id: string; status: StudioStatus; model: string; resolution: string; prompt: string;
  audio_clip: { start_seconds: number; duration_seconds: number; is_full: boolean };
  created_at: string; updated_at: string; progress: number | null; provider_status: string | null;
  usage: StudioUsage; error: string | null; file_url: string | null; file_bytes: number | null; needs_confirmation: boolean;
  idempotent_replay?: boolean; already_confirmed?: boolean; ignored_parameters?: string[];
}
export interface StudioJobRequest {
  model: string; prompt: string; resolution: string; idempotency_key: string;
  audio_clip: { upload_id: string; start_seconds: number; duration_seconds: number; is_full: boolean };
  visual_image: { upload_id: string };
}

/** Error with the server's error code and extra fields (for example estimated_cost and cap). */
export class StudioError extends ApiError {
  constructor(message: string, status: number | undefined, public code: string, public data: Record<string, unknown>) {
    super(message, status);
  }
}

const MESSAGES: Record<string, string> = {
  identity_required: "אין זיהוי משתמש מאומת. התחבר מחדש לאתר.",
  unsupported_type: "סוג קובץ לא נתמך. תמונה: JPG או PNG. שמע: MP3 או WAV.",
  content_does_not_match_type: "תוכן הקובץ לא תואם לסוג שלו.",
  file_too_large: "הקובץ גדול מדי.",
  upload_failed: "העלאת הקובץ נכשלה.",
  audio_not_readable: "לא ניתן לקרוא את קובץ השמע.",
  upload_not_found: "הקבצים שהועלו פגו או לא נמצאו. נסה שוב והם יועלו מחדש.",
  idempotency_key_required: "חסר מזהה בקשה. נסה שוב.",
  idempotency_key_reused_with_different_request: "הבקשה השתנתה. נסה שוב.",
  prompt_required: "יש לכתוב פרומפט לתנועה ולשירה.",
  upload_ids_required: "יש לבחור תמונה וקובץ שמע.",
  model_not_allowed: "המודל לא זמין בסטודיו.",
  model_not_available: "המודל לא זמין כרגע אצל הספק.",
  resolution_not_supported: "הרזולוציה לא נתמכת במודל הזה.",
  over_budget_cap: "העלות המשוערת חורגת מתקרת התקציב. קצר את הקטע או בחר 1080p.",
  start_out_of_range: "נקודת ההתחלה מחוץ לשיר.",
  clip_too_short: "הקטע קצר מדי.",
  clip_too_long: "הקטע ארוך מדי.",
  audio_cut_failed: "חיתוך קטע השמע נכשל.",
  catalog_unavailable: "מחירון הספק לא זמין כרגע. נסה שוב בעוד רגע.",
  confirmation_mismatch: "העלות השתנתה. בדוק את ההערכה החדשה ואשר שוב.",
  price_changed: "המחיר אצל הספק השתנה. בדוק את ההערכה החדשה ואשר שוב.",
  quote_expired: "הצעת המחיר פגה. חשב עלות מחדש.",
  input_links_not_public: "הגנרציה עוד לא הופעלה בשרת. שום דבר לא נשלח ולא חויב.",
  generation_disabled: "הגנרציה כבויה בשרת. שום דבר לא נשלח ולא חויב.",
  provider_key_missing: "חסר מפתח ספק בשרת. שום דבר לא נשלח.",
  too_many_active_jobs: "יש כבר משימות פעילות. המתן שיסתיימו.",
  cannot_cancel_after_confirmation: "אי אפשר לבטל משימה שכבר נשלחה לספק.",
  clip_missing: "קטע השמע של ההצעה כבר לא קיים. חשב עלות מחדש.",
  image_missing: "התמונה של ההצעה כבר לא קיימת. חשב עלות מחדש.",
  not_ready: "הסרטון עוד לא מוכן.",
  not_found: "המשימה לא נמצאה.",
};
export function studioMessage(code: string, status?: number): string {
  return MESSAGES[code] ?? (status !== undefined && status >= 500 ? "שגיאת שרת. נסה שוב בעוד רגע." : `הבקשה נכשלה (${code})`);
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") throw new StudioError("השרת לא הגיב בזמן.", 408, "timeout", {});
    throw new StudioError("אין חיבור לשרת. בדוק את החיבור ונסה שוב.", undefined, "network", {});
  }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { const j: unknown = JSON.parse(text); if (j && typeof j === "object") body = j as Record<string, unknown>; } catch { /* not json */ }
  if (!res.ok) {
    const code = typeof body["error"] === "string" ? body["error"] : `http_${res.status}`;
    throw new StudioError(studioMessage(code, res.status), res.status, code, body);
  }
  return body as T;
}
const postJson = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Real content type for the upload (some browsers leave file.type empty for WAV). */
export function studioContentType(file: File): string {
  const t = (file.type || "").toLowerCase();
  if (t) return t;
  if (/\.mp3$/i.test(file.name)) return "audio/mpeg";
  if (/\.wav$/i.test(file.name)) return "audio/wav";
  if (/\.jpe?g$/i.test(file.name)) return "image/jpeg";
  if (/\.png$/i.test(file.name)) return "image/png";
  return "application/octet-stream";
}
export const STUDIO_AUDIO_TYPES = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave"];
export const STUDIO_IMAGE_TYPES = ["image/jpeg", "image/png"];

/** Server prices as VideoModel entries, so the existing local estimate (lipSyncEstimate) keeps working. */
export function studioModelsAsVideoModels(info: StudioInfo): VideoModel[] {
  return info.models.map((m) => ({
    id: m.id,
    name: m.name,
    supported_resolutions: m.resolutions,
    pricing_skus: Object.fromEntries(Object.entries(m.price_per_second_usd).map(([res, usd]) => [`duration_seconds_${res.toLowerCase()}`, String(usd)])),
  }));
}

/** URL of the finished MP4. download=true asks the server for a file download instead of inline playback. */
export function studioFileUrl(job: StudioJob, download = false): string | null {
  if (!job.file_url) return null;
  if (isMockMode()) return DEMO_VIDEO_URL;
  return download ? `${job.file_url}?download=1` : job.file_url;
}

// ---------- real calls ----------
export async function getStudioInfo(): Promise<StudioInfo | null> {
  if (isMockMode()) return mock.info();
  const r = await call<{ studio?: StudioInfo }>("/api/videos/models", {}, 30_000);
  return r.studio ?? null;
}

/** Raw-body upload with progress (0..1). Big audio files on mobile can take minutes, so the timeout is long. */
export function uploadStudioFile(file: File, onProgress?: (p: number) => void): Promise<StudioUpload> {
  if (isMockMode()) return mock.upload(file, onProgress);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/videos/uploads");
    xhr.timeout = 10 * 60_000;
    xhr.setRequestHeader("Content-Type", studioContentType(file));
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let r: Record<string, unknown> = {};
      try { r = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { /* not json */ }
      if (xhr.status >= 200 && xhr.status < 300 && typeof r["upload_id"] === "string") { resolve(r as unknown as StudioUpload); return; }
      const code = typeof r["error"] === "string" ? r["error"] : `http_${xhr.status}`;
      reject(new StudioError(studioMessage(code, xhr.status), xhr.status, code, r));
    };
    xhr.onerror = () => reject(new StudioError("אין חיבור לשרת. בדוק את החיבור ונסה שוב.", undefined, "network", {}));
    xhr.ontimeout = () => reject(new StudioError("ההעלאה נמשכה יותר מדי זמן.", 408, "timeout", {}));
    xhr.send(file);
  });
}

/** Creates a job and returns the server quote. Safe to repeat with the same idempotency_key (same job comes back). */
export async function createStudioJob(body: StudioJobRequest, mockAudioSeconds?: number): Promise<StudioJob> {
  if (isMockMode()) return mock.create(body, mockAudioSeconds);
  return call<StudioJob>("/api/videos", postJson(body));
}

/** The only call that can cost money. Never retry it automatically. */
export async function confirmStudioJob(id: string, estimatedCost: number): Promise<StudioJob> {
  if (isMockMode()) return mock.confirm(id, estimatedCost);
  return call<StudioJob>(`/api/videos/${encodeURIComponent(id)}/confirm`, postJson({ confirm_estimated_cost: estimatedCost }), 90_000);
}

export async function cancelStudioJob(id: string): Promise<StudioJob> {
  if (isMockMode()) return mock.cancel(id);
  return call<StudioJob>(`/api/videos/${encodeURIComponent(id)}/cancel`, postJson({}));
}

export async function getStudioJob(id: string): Promise<StudioJob> {
  if (isMockMode()) return mock.get(id);
  return call<StudioJob>(`/api/videos/${encodeURIComponent(id)}`);
}

export async function listStudioJobs(limit = 30): Promise<StudioJob[]> {
  if (isMockMode()) return mock.list();
  return (await call<{ jobs?: StudioJob[] }>(`/api/videos?limit=${limit}`)).jobs ?? [];
}

// ---------- Lovable preview: in-memory simulation (no network, no charge) ----------
const mock = (() => {
  const PRICES: Record<string, Record<string, number>> = {
    "heygen/heygen-avatar-6-turbo": { "1080p": 0.05, "2K": 0.0875 },
    "heygen/heygen-avatar-6": { "1080p": 0.1, "2K": 0.145 },
  };
  const jobs = new Map<string, StudioJob & { startedAt?: number }>();
  const keys = new Map<string, string>();
  const uploads = new Map<string, { kind: "audio" | "image" }>();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const now = () => new Date().toISOString();
  const cents = (x: number) => Math.ceil(x * 100 - 1e-9) / 100;
  const fail = (code: string, status: number, data: Record<string, unknown> = {}): never => { throw new StudioError(studioMessage(code, status), status, code, data); };
  const find = (id: string) => jobs.get(id) ?? fail("not_found", 404);
  const tick = (j: StudioJob & { startedAt?: number }) => {
    if (j.status === "processing" && j.startedAt) {
      const p = Math.min(100, Math.round((Date.now() - j.startedAt) / 80));
      j.progress = p; j.updated_at = now();
      if (p >= 100) Object.assign(j, { status: "completed", provider_status: "completed", file_url: DEMO_VIDEO_URL, file_bytes: 1, usage: { ...j.usage, actual_cost: j.usage.estimated_cost, actual_cost_verified: true } });
    }
    return { ...j };
  };
  return {
    info: async (): Promise<StudioInfo> => {
      await sleep(50);
      return {
        models: Object.entries(PRICES).map(([id, p]) => ({ id, name: id === "heygen/heygen-avatar-6" ? "HeyGen: Avatar 6 (דמו)" : "HeyGen: Avatar 6 Turbo (דמו)", driven_by: "audio", resolutions: Object.keys(p), price_per_second_usd: p, supports_aspect_ratio: false, min_seconds: 2, max_seconds: 300 })),
        defaults: { model: "heygen/heygen-avatar-6-turbo", resolution: "1080p", trial_seconds: 10 },
        caps_usd: { trial: 1, full: 20 },
        limits: { audio_types: ["audio/mpeg", "audio/wav"], image_types: ["image/jpeg", "image/png"], max_audio_bytes: 50 * 1024 * 1024, max_image_bytes: 10 * 1024 * 1024 },
        generation_enabled: true, prices_fetched_at: now(), prices_stale: false,
      };
    },
    upload: async (file: File, onProgress?: (p: number) => void): Promise<StudioUpload> => {
      for (let i = 1; i <= 5; i++) { await sleep(80); onProgress?.(i / 5); }
      const kind = studioContentType(file).startsWith("audio/") ? "audio" : "image";
      const id = `up_demo${crypto.randomUUID().replace(/-/g, "").slice(0, 17)}`;
      uploads.set(id, { kind });
      return { upload_id: id, kind, bytes: file.size, duration_seconds: null, expires_at: new Date(Date.now() + 86_400_000).toISOString() };
    },
    create: async (b: StudioJobRequest, audioSeconds?: number): Promise<StudioJob> => {
      await sleep(300);
      const prev = keys.get(b.idempotency_key);
      if (prev) return { ...find(prev), idempotent_replay: true };
      const price = PRICES[b.model]?.[b.resolution];
      if (price === undefined) return fail("resolution_not_supported", 400);
      if (!b.prompt.trim()) return fail("prompt_required", 400);
      const total = audioSeconds && audioSeconds > 0 ? audioSeconds : 240;
      const seconds = b.audio_clip.is_full ? total : Math.min(b.audio_clip.duration_seconds, total - b.audio_clip.start_seconds);
      if (!(seconds >= 2)) return fail("clip_too_short", 422);
      if (seconds > 300.05) return fail("clip_too_long", 422, { max_seconds: 300 });
      const cap = b.audio_clip.is_full ? 20 : 1;
      const est = cents(seconds * price);
      if (est > cap) return fail("over_budget_cap", 422, { estimated_cost: est, cap, currency: "USD" });
      const id = `vs_demo${crypto.randomUUID().replace(/-/g, "").slice(0, 19)}`;
      const j: StudioJob = {
        id, status: "awaiting_confirmation", model: b.model, resolution: b.resolution, prompt: b.prompt,
        audio_clip: { start_seconds: b.audio_clip.is_full ? 0 : b.audio_clip.start_seconds, duration_seconds: seconds, is_full: b.audio_clip.is_full },
        created_at: now(), updated_at: now(), progress: null, provider_status: null,
        usage: { currency: "USD", estimated_cost: est, actual_cost: null, actual_cost_verified: false, cap },
        error: null, file_url: null, file_bytes: null, needs_confirmation: true, ignored_parameters: [],
      };
      jobs.set(id, j); keys.set(b.idempotency_key, id);
      return { ...j };
    },
    confirm: async (id: string, est: number): Promise<StudioJob> => {
      await sleep(300);
      const j = find(id);
      if (j.status !== "awaiting_confirmation") return { ...tick(j), already_confirmed: true };
      if (Math.abs(est - j.usage.estimated_cost) > 0.0051) return fail("confirmation_mismatch", 409, { estimated_cost: j.usage.estimated_cost });
      Object.assign(j, { status: "processing", needs_confirmation: false, provider_status: "pending", progress: 0, startedAt: Date.now(), updated_at: now() });
      return { ...j };
    },
    cancel: async (id: string): Promise<StudioJob> => {
      await sleep(100);
      const j = find(id);
      if (j.status !== "awaiting_confirmation") return fail("cannot_cancel_after_confirmation", 409, { status: j.status });
      Object.assign(j, { status: "cancelled", needs_confirmation: false, updated_at: now() });
      return { ...j };
    },
    get: async (id: string): Promise<StudioJob> => { await sleep(50); return tick(find(id)); },
    list: async (): Promise<StudioJob[]> => { await sleep(50); return [...jobs.values()].map(tick).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
  };
})();

function SourcePicker({ label, kind, videoOnly = false, onChange }: {
  label: string; kind: "visual" | "audio"; videoOnly?: boolean; onChange: (file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) { setUrl(""); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  const select = (next: File | null) => { setFile(next); onChange(next); };
  return <div className="min-w-0 space-y-2">
    <span className="block text-sm font-medium">{label}</span>
    <input hidden ref={input} type="file" aria-label={label} accept={kind === "audio" ? "audio/*" : videoOnly ? "video/*" : "image/*,video/*"} onChange={(event) => {
      const next = event.target.files?.[0];
      event.target.value = "";
      if (!next) return;
      const error = validateAudioFile(next, kind, videoOnly);
      if (error) { toast.error(error); return; }
      select(next);
    }} />
    {file ? <>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 break-all text-sm">{file.name}</span>
        <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`הסר ${label}`} title={`הסר ${label}`} onClick={() => select(null)}><X /></Button>
      </div>
      {url && (kind === "audio" ? <audio src={url} controls className="w-full" aria-label={`האזנה למקור: ${label}`} /> : file.type.startsWith("image/") ? <img src={url} alt="תמונת המקור" className="max-h-48 w-full object-contain" /> : <video src={url} controls playsInline className="max-h-48 w-full" aria-label="סרטון המקור" />)}
    </> : <Button variant="outline" className="min-h-11 w-full" onClick={() => input.current?.click()}><FileUp />בחר קובץ</Button>}
  </div>;
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

export function VideoAudioStudio() {
  const [tool, setTool] = useState<AudioTool>("lip");
  const [settings, setSettings] = useState<AudioSettings>({ ...DEFAULT_AUDIO_SETTINGS });
  const [visual, setVisual] = useState<File | null>(null);
  const [audio, setAudio] = useState<File | null>(null);
  const [revision, setRevision] = useState(0);
  const [prepared, setPrepared] = useState<string | null>(null);
  const patch = (value: Partial<AudioSettings>) => { setSettings((current) => ({ ...current, ...value })); setPrepared(null); };
  const resetSources = () => { setVisual(null); setAudio(null); setPrepared(null); setRevision((current) => current + 1); };
  const changeTool = (next: AudioTool) => { setTool(next); resetSources(); };
  const prepare = () => {
    const error = validateAudioDemo(tool, settings, { visual: !!visual, audio: !!audio });
    if (error) { toast.error(error); return; }
    // A preparation document, NOT an API payload or a processing result.
    setPrepared(JSON.stringify({
      kind: "video-audio-preparation", processingConnected: false, tool,
      sourceNames: { visual: visual?.name ?? null, audio: audio?.name ?? null },
      settings: tool === "clone" ? { script: settings.script.trim(), consent: settings.consent }
        : tool === "music" ? { mood: settings.mood, duration: settings.duration, instrumental: settings.instrumental }
        : tool === "beat" ? { cutEvery: settings.cutEvery }
        : tool === "sfx" ? { volume: settings.sfxVolume }
        : tool === "denoise" ? { noise: settings.noise, echo: settings.echo, isolate: settings.isolate }
        : { audioSource: "uploaded" },
    }, null, 2));
  };
  const download = () => {
    if (!prepared) return;
    const url = URL.createObjectURL(new Blob([prepared], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = `video-audio-${tool}-preparation.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const needsVisual = tool === "lip" || tool === "beat" || tool === "sfx";
  const needsAudio = tool === "lip" || tool === "clone" || tool === "beat" || tool === "denoise";
  return <section className="mx-auto max-w-6xl px-4 pt-4 md:px-6" dir="rtl" aria-label="כלי קול וסאונד">
    <details className="border-y border-border py-3">
      <summary className="min-h-11 cursor-pointer text-base font-semibold"><AudioLines className="me-2 inline size-5" />קול, שפתיים וסאונד <span className="text-xs font-normal text-muted-foreground">· ממתין לחיבור VPS</span></summary>
      <p role="status" className="mb-4 text-sm text-muted-foreground">עיבוד אמיתי טרם חובר. הקבצים נשארים זמנית בדפדפן; לא יישלחו ולא יעובדו.</p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6" role="tablist" aria-label="כלי סאונד">
        {audioTools.map((option, index) => <Button key={option.id} id={`audio-tab-${option.id}`} role="tab" aria-selected={tool === option.id} aria-controls="audio-tool-panel" tabIndex={tool === option.id ? 0 : -1} variant="outline" className={cn("min-h-11 whitespace-normal px-2", tool === option.id && "border-primary bg-accent")} onClick={() => changeTool(option.id)} onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? audioTools.length - 1 : (index + (event.key === "ArrowLeft" ? 1 : -1) + audioTools.length) % audioTools.length;
          const next = audioTools[nextIndex];
          if (next) { changeTool(next.id); document.getElementById(`audio-tab-${next.id}`)?.focus(); }
        }}>{option.label}</Button>)}
      </div>
      <div id="audio-tool-panel" role="tabpanel" aria-labelledby={`audio-tab-${tool}`} className="min-w-0 space-y-4 py-5">
        <div key={`${tool}-${revision}`} className="grid min-w-0 gap-4 md:grid-cols-2">
          {needsVisual && <SourcePicker kind="visual" label={tool === "lip" ? "תמונה או סרטון מקור" : "סרטון מקור"} videoOnly={tool !== "lip"} onChange={(file) => { setVisual(file); setPrepared(null); }} />}
          {needsAudio && <SourcePicker kind="audio" label={tool === "clone" ? "דוגמת קול" : tool === "beat" ? "מוזיקה לעריכה" : "הקלטת שמע"} onChange={(file) => { setAudio(file); setPrepared(null); }} />}
        </div>
        {tool === "lip" && <LipSyncStudio visual={visual} audio={audio} />}
        {tool === "clone" && <>
          <label className="block text-sm" htmlFor="audio-script">טקסט לקריינות</label>
          <textarea id="audio-script" rows={3} value={settings.script} onChange={(event) => patch({ script: event.target.value })} className="w-full resize-y rounded-md border border-input bg-background p-3 text-base" />
          <Check label="זה הקול שלי או שיש לי רשות מפורשת מבעל הקול" checked={settings.consent} onChange={(consent) => patch({ consent })} />
        </>}
        {tool === "music" && <>
          <fieldset><legend className="mb-2 text-sm">אווירה</legend><div className="flex flex-wrap gap-2">{audioMoods.map((mood) => <Button key={mood.id} variant="outline" aria-pressed={settings.mood === mood.id} className={cn("min-h-11", settings.mood === mood.id && "border-primary bg-accent")} onClick={() => patch({ mood: mood.id })}>{mood.label}</Button>)}</div></fieldset>
          <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm">משך בשניות<input aria-label="משך המוזיקה בשניות" type="number" min={3} max={180} value={settings.duration} onChange={(event) => patch({ duration: Number(event.target.value) })} className="min-h-11 w-24 rounded-md border border-input bg-background px-3 text-base" /></label>
          <Check label="ללא שירה" checked={settings.instrumental} onChange={(instrumental) => patch({ instrumental })} />
          <p className="text-xs text-muted-foreground">זכויות השימוש במוזיקה ייקבעו לפי ספק ההפקה; אין כאן הבטחה למוזיקה ללא זכויות יוצרים.</p>
        </>}
        {tool === "beat" && <>
          <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm">מעבר סצנה בכל<select aria-label="מספר ביטים בין מעברים" value={settings.cutEvery} onChange={(event) => patch({ cutEvery: Number(event.target.value) })} className="min-h-11 rounded-md border border-input bg-background px-3 text-base">{[1, 2, 4, 8].map((value) => <option key={value} value={value}>{value} ביטים</option>)}</select></label>
          <details><summary className="min-h-11 cursor-pointer text-sm">דוגמה לתזמון מעברים</summary><p className="text-xs text-muted-foreground">{audioDemo.label}</p><div className="mt-2 flex flex-wrap gap-3 text-sm">{sampleBeatCuts(audioDemo.beats, settings.cutEvery, 8).map((time) => <span key={time}>{time.toFixed(1)} שנ׳</span>)}</div></details>
        </>}
        {tool === "sfx" && <>
          <label className="flex min-h-11 flex-wrap items-center gap-3 text-sm">עוצמת אפקטים: {settings.sfxVolume}%<input aria-label="עוצמת אפקטים" type="range" min={0} max={100} step={5} value={settings.sfxVolume} onChange={(event) => patch({ sfxVolume: Number(event.target.value) })} className="min-h-11 max-w-full accent-primary" /></label>
          <details><summary className="min-h-11 cursor-pointer text-sm">דוגמה לתכנית אפקטים</summary><p className="text-xs text-muted-foreground">{audioDemo.label}</p><ul className="mt-2 space-y-2 text-sm">{audioDemo.effects.map((effect) => <li key={effect.time}>{effect.time} שנ׳ · {effect.label}</li>)}</ul></details>
        </>}
        {tool === "denoise" && <div className="flex flex-wrap gap-x-6"><Check label="הסרת רעשי רקע" checked={settings.noise} onChange={(noise) => patch({ noise })} /><Check label="הפחתת הד" checked={settings.echo} onChange={(echo) => patch({ echo })} /><Check label="בידוד קול הדובר" checked={settings.isolate} onChange={(isolate) => patch({ isolate })} /></div>}
        {(needsVisual || needsAudio) && <p className="text-xs text-muted-foreground">קובץ מקור עד 25MB להכנת ההגדרות. התצוגה וההאזנה הן למקור בלבד.</p>}
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-11" variant="outline" onClick={prepare}>הכן הגדרות</Button>
          {tool !== "lip" && <Button className="min-h-11" disabled>הפעל ב־VPS · טרם חובר</Button>}
          <Button variant="ghost" className="min-h-11" onClick={() => { setSettings({ ...DEFAULT_AUDIO_SETTINGS }); resetSources(); }}><RotateCcw />אפס</Button>
        </div>
        {prepared && <div role="status" className="space-y-2 border-t border-border pt-3"><p className="text-sm">ההגדרות מוכנות בלבד — לא נוצר פלט מעובד.</p><Button variant="outline" className="min-h-11" onClick={download}><Download />הורד הגדרות</Button></div>}
      </div>
    </details>
  </section>;
}
