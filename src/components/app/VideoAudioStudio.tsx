// Video Studio client: one image + one audio file -> music clip (server routes /api/videos/*).
// Contract: VIDEO_STUDIO_API.md. The money rules live on the server; this client only follows them:
// - files go up as raw bytes and are referenced by upload_id (never by URL or path);
// - a job is created with an idempotency key and comes back as a server-side quote (no charge);
// - only confirmStudioJob() can cost money, it sends the exact estimate the user saw, and it is never retried here.
// In Lovable preview (isMockMode) everything below is simulated in memory: no network call, no charge.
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
