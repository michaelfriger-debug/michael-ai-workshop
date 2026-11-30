// Video editor client (stage 1): trim, join, speed, crossfade, export MP4 / GIF. Server routes: /api/videos/edit/*.
// Editing runs on the server with ffmpeg: no provider, no charge. Sources are referenced by id (never by URL or path).
// In Lovable preview (isMockMode) everything is simulated in memory: no network call.
import { ApiError, DEMO_VIDEO_URL, isMockMode } from "@/lib/api";

export type EditStatus = "queued" | "processing" | "completed" | "failed" | "cancelled";
export const EDIT_FINAL: ReadonlySet<EditStatus> = new Set(["completed", "failed", "cancelled"]);
export const EDIT_STATUS_LABEL: Record<EditStatus, string> = {
  queued: "בתור", processing: "בעיבוד", completed: "הושלם", failed: "נכשל", cancelled: "בוטל",
};
export type EditFormat = "mp4" | "gif";
export type EditTransitionType = "none" | "fade" | "fadeblack" | "wipeleft" | "circleopen" | "pixelize";
export const EDIT_TRANSITION_LABEL: Record<EditTransitionType, string> = {
  none: "ללא (חיתוך)", fade: "קרוססייד", fadeblack: "דהייה לשחור", wipeleft: "גלישה שמאלה", circleopen: "זום (עיגול)", pixelize: "דיסולב (פיקסלים)",
};
export type PipPosition = "tl" | "tr" | "bl" | "br";
export const PIP_POSITION_LABEL: Record<PipPosition, string> = { tl: "שמאל-עליון", tr: "ימין-עליון", bl: "שמאל-תחתון", br: "ימין-תחתון" };
export interface PipSpec { source: EditSource; position: PipPosition; size: number; start: number; end: number }
export type AudioMode = "replace" | "mix";
export const EDIT_AUDIO_MODE_LABEL: Record<AudioMode, string> = { replace: "החלפה מלאה", mix: "מיקס עם המקור" };
export interface AudioSpec { source: EditSource; mode: AudioMode; volume: number; orig_volume: number; start: number; end: number }
export const EDIT_SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;

export interface EditLimits {
  max_upload_bytes: number; max_clips: number; max_total_seconds: number; max_gif_seconds: number;
  speeds: number[]; transitions: string[]; formats: string[]; transition_seconds: { min: number; max: number }; upload_types: string[];
  /** Absent on a server that has not been updated with captions yet. */
  captions?: { max: number; max_text: number; sizes: string[]; positions: string[]; backgrounds: string[] };
  transcribe?: { available: boolean; languages: string[]; max_source_seconds: number };
  /** Absent on a server that has not been updated with picture-in-picture yet. */
  pip_positions?: string[]; pip_size?: { min: number; max: number };
  /** Absent on a server that has not been updated with a separate audio track yet. */
  audio_modes?: AudioMode[]; audio_volume?: { min: number; max: number };
}
export type CaptionSize = "small" | "medium" | "large";
export type CaptionPosition = "bottom" | "top";
export type CaptionBg = "box" | "outline";
export interface CaptionStyle { size: CaptionSize; position: CaptionPosition; bg: CaptionBg }
export interface EditCaption { start: number; end: number; text: string }
export type TranscribeLang = "he" | "en";
export interface EditTranscript {
  transcript_id: string; status: "queued" | "processing" | "completed" | "failed"; language: TranscribeLang; error: string | null;
  segments: EditCaption[] | null; created_at: string; updated_at: string; idempotent_replay?: boolean;
}
export interface EditUpload { upload_id: string; name: string; bytes: number; duration_seconds: number; width: number; height: number; has_audio: boolean; expires_at: string }
export interface EditStudioClip { job_id: string; prompt: string; seconds: number; created_at: string }
export interface EditSources { uploads: EditUpload[]; studio_clips: EditStudioClip[] }
export type EditSource = { upload_id: string } | { job_id: string };
export interface EditClipSpec { source: EditSource; start: number; end: number; speed: number }
export interface EditRequest {
  idempotency_key: string; clips: EditClipSpec[];
  transition: { type: EditTransitionType; duration?: number }; output: { format: EditFormat };
  captions?: EditCaption[]; caption_style?: CaptionStyle; pip?: PipSpec; audio?: AudioSpec;
}
export interface EditJob {
  id: string; status: EditStatus; format: EditFormat; clips: number; transition: { type: EditTransitionType; duration: number };
  output_seconds: number; error: string | null; created_at: string; updated_at: string; file_url: string | null; file_bytes: number | null;
  idempotent_replay?: boolean; captions?: number; pip?: boolean; audio?: boolean;
}

export class EditError extends ApiError {
  constructor(message: string, status: number | undefined, public code: string, public data: Record<string, unknown>) {
    super(message, status);
  }
}

const MESSAGES: Record<string, string> = {
  identity_required: "אין זיהוי משתמש מאומת. התחבר מחדש לאתר.",
  unsupported_type: "סוג קובץ לא נתמך. אפשר MP4, MOV או WEBM.",
  content_does_not_match_type: "תוכן הקובץ לא תואם לסוג שלו.",
  file_too_large: "הקובץ גדול מדי.",
  upload_failed: "העלאת הקובץ נכשלה.",
  video_not_readable: "לא ניתן לקרוא את קובץ הווידאו.",
  video_too_long: "הסרטון ארוך מדי לעריכה.",
  idempotency_key_required: "חסר מזהה בקשה. נסה שוב.",
  idempotency_key_reused_with_different_request: "הבקשה השתנתה. נסה שוב.",
  clips_required: "הוסף לפחות קטע אחד לציר.",
  too_many_clips: "יש יותר מדי קטעים.",
  source_not_found: "אחד המקורות פג או לא נמצא. העלה אותו מחדש.",
  bad_speed: "מהירות לא נתמכת.",
  bad_range: "טווח החיתוך לא תקין. ההתחלה חייבת להיות לפני הסוף, ובתוך אורך הסרטון.",
  bad_format: "פורמט ייצוא לא נתמך.",
  bad_transition: "סוג מעבר לא נתמך.",
  bad_transition_duration: "משך המעבר חייב להיות בין חצי שנייה לשתי שניות.",
  clip_too_short_for_transition: "קטע קצר מדי למעבר הזה. קצר את המעבר או הארך את הקטע.",
  output_too_long: "התוצאה ארוכה מדי.",
  gif_too_long: "GIF יכול להיות קצר יותר. קצר את התוצאה.",
  too_many_active_jobs: "יש כבר עריכות פעילות. המתן שיסתיימו.",
  not_ready: "הקובץ עוד לא מוכן.",
  not_found: "העריכה לא נמצאה.",
  cannot_cancel: "אי אפשר לבטל עריכה שכבר התחילה.",
  bad_captions: "רשימת הכתוביות לא תקינה.",
  bad_caption: "כתובית לא תקינה. צריך טקסט עד 120 תווים, ואורך של 0.2 שניות לפחות בתוך אורך הסרטון.",
  too_many_captions: "יש יותר מדי כתוביות.",
  bad_caption_style: "עיצוב הכתוביות לא נתמך.",
  transcribe_not_installed: "זיהוי הדיבור עוד לא הותקן בשרת.",
  bad_language: "השפה לא נתמכת.",
  source_too_long_for_transcribe: "הסרטון ארוך מדי לזיהוי דיבור אוטומטי.",
  source_has_no_audio: "בסרטון הזה אין קול.",
  bad_pip_position: "מיקום תמונה-בתוך-תמונה לא נתמך.",
  bad_pip_size: "גודל תמונה-בתוך-תמונה לא נתמך.",
  bad_pip_range: "טווח הזמן של תמונה-בתוך-תמונה לא תקין.",
  pip_source_not_found: "מקור תמונה-בתוך-תמונה פג או לא נמצא. העלה אותו מחדש.",
  pip_source_too_short: "הסרטון שנבחר לתמונה-בתוך-תמונה קצר מדי לטווח הזמן שנבחר.",
  audio_track_requires_mp4: "פס קול נפרד אפשרי רק בייצוא MP4, לא ב-GIF.",
  bad_audio_mode: "מצב פס הקול הנפרד לא נתמך.",
  bad_audio_volume: "עוצמת פס הקול הנפרד לא תקינה.",
  bad_audio_orig_volume: "עוצמת השמע המקורי לא תקינה.",
  bad_audio_range: "טווח הזמן של פס הקול הנפרד לא תקין.",
  audio_source_not_found: "מקור פס הקול הנפרד פג או לא נמצא. העלה אותו מחדש.",
  audio_source_has_no_audio: "בקובץ שנבחר לפס הקול הנפרד אין קול.",
  audio_source_too_short: "הסרטון שנבחר לפס הקול הנפרד קצר מדי לטווח הזמן שנבחר.",
};
export function editMessage(code: string, status?: number): string {
  return MESSAGES[code] ?? (status !== undefined && status >= 500 ? "שגיאת שרת. נסה שוב בעוד רגע." : `הבקשה נכשלה (${code})`);
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e instanceof DOMException && e.name === "TimeoutError") throw new EditError("השרת לא הגיב בזמן.", 408, "timeout", {});
    throw new EditError("אין חיבור לשרת. בדוק את החיבור ונסה שוב.", undefined, "network", {});
  }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { const j: unknown = JSON.parse(text); if (j && typeof j === "object") body = j as Record<string, unknown>; } catch { /* not json */ }
  if (!res.ok) {
    const code = typeof body["error"] === "string" ? body["error"] : `http_${res.status}`;
    throw new EditError(editMessage(code, res.status), res.status, code, body);
  }
  return body as T;
}
const postJson = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const EDIT_UPLOAD_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
/** Real content type for the upload (some browsers leave file.type empty). */
export function editContentType(file: File): string {
  const t = (file.type || "").toLowerCase();
  if (t) return t;
  if (/\.mp4$/i.test(file.name)) return "video/mp4";
  if (/\.mov$/i.test(file.name)) return "video/quicktime";
  if (/\.webm$/i.test(file.name)) return "video/webm";
  return "application/octet-stream";
}

/** URL of the finished file. download=true asks the server for a file download instead of inline display. */
export function editFileUrl(job: EditJob, download = false): string | null {
  if (!job.file_url) return null;
  if (isMockMode()) return job.format === "gif" ? null : DEMO_VIDEO_URL;
  return download ? `${job.file_url}?download=1` : job.file_url;
}

export async function getEditInfo(): Promise<{ limits: EditLimits; jobs: EditJob[] }> {
  if (isMockMode()) return mock.info();
  return call("/api/videos/edit", {}, 30_000);
}
export async function getEditSources(): Promise<EditSources> {
  if (isMockMode()) return mock.sources();
  return call("/api/videos/edit/sources", {}, 30_000);
}
/** Raw-body upload with progress (0..1). */
export function uploadEditVideo(file: File, onProgress?: (p: number) => void): Promise<EditUpload> {
  if (isMockMode()) return mock.upload(file, onProgress);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/videos/edit/uploads?name=${encodeURIComponent(file.name.slice(0, 80))}`);
    xhr.timeout = 15 * 60_000;
    xhr.setRequestHeader("Content-Type", editContentType(file));
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      let r: Record<string, unknown> = {};
      try { r = JSON.parse(xhr.responseText) as Record<string, unknown>; } catch { /* not json */ }
      if (xhr.status >= 200 && xhr.status < 300 && typeof r["upload_id"] === "string") { resolve(r as unknown as EditUpload); return; }
      const code = typeof r["error"] === "string" ? r["error"] : `http_${xhr.status}`;
      reject(new EditError(editMessage(code, xhr.status), xhr.status, code, r));
    };
    xhr.onerror = () => reject(new EditError("אין חיבור לשרת. בדוק את החיבור ונסה שוב.", undefined, "network", {}));
    xhr.ontimeout = () => reject(new EditError("ההעלאה נמשכה יותר מדי זמן.", 408, "timeout", {}));
    xhr.send(file);
  });
}
/** Starts speech recognition on the server (free, local). The same source and language is only recognised once. */
export async function startTranscribe(source: EditSource, language: TranscribeLang): Promise<EditTranscript> {
  if (isMockMode()) return mock.transcribe(source, language);
  return call<EditTranscript>("/api/videos/edit/transcribe", postJson({ source, language }));
}
export async function getTranscript(id: string): Promise<EditTranscript> {
  if (isMockMode()) return mock.transcript(id);
  return call<EditTranscript>(`/api/videos/edit/transcripts/${encodeURIComponent(id)}`);
}
/** Safe to repeat with the same idempotency_key (the same job comes back). */
export async function createEditJob(body: EditRequest): Promise<EditJob> {
  if (isMockMode()) return mock.create(body);
  return call<EditJob>("/api/videos/edit", postJson(body));
}
export async function getEditJob(id: string): Promise<EditJob> {
  if (isMockMode()) return mock.get(id);
  return call<EditJob>(`/api/videos/edit/${encodeURIComponent(id)}`);
}
export async function cancelEditJob(id: string): Promise<EditJob> {
  if (isMockMode()) return mock.cancel(id);
  return call<EditJob>(`/api/videos/edit/${encodeURIComponent(id)}/cancel`, postJson({}));
}

// ---------- Lovable preview: in-memory simulation (no network) ----------
const mock = (() => {
  const LIMITS: EditLimits = {
    max_upload_bytes: 300 * 1024 * 1024, max_clips: 12, max_total_seconds: 180, max_gif_seconds: 15,
    speeds: [...EDIT_SPEEDS], transitions: ["none", "fade", "fadeblack", "wipeleft", "circleopen", "pixelize"], formats: ["mp4", "gif"], transition_seconds: { min: 0.5, max: 2 }, upload_types: EDIT_UPLOAD_TYPES,
    captions: { max: 200, max_text: 120, sizes: ["small", "medium", "large"], positions: ["bottom", "top"], backgrounds: ["box", "outline"] },
    transcribe: { available: true, languages: ["he", "en"], max_source_seconds: 600 },
    pip_positions: ["tl", "tr", "bl", "br"], pip_size: { min: 0.15, max: 0.6 },
    audio_modes: ["replace", "mix"], audio_volume: { min: 0, max: 1 },
  };
  const transcripts = new Map<string, EditTranscript & { startedAt: number }>();
  const uploads: EditUpload[] = [];
  const jobs = new Map<string, EditJob & { startedAt: number }>();
  const keys = new Map<string, string>();
  const wait = <T,>(v: T, ms = 150) => new Promise<T>((r) => setTimeout(() => r(v), ms));
  const view = (j: EditJob & { startedAt: number }): EditJob => {
    const age = Date.now() - j.startedAt;
    const status: EditStatus = j.status === "cancelled" ? "cancelled" : age > 4000 ? "completed" : age > 1000 ? "processing" : "queued";
    const { startedAt: _s, ...rest } = j;
    return { ...rest, status, file_url: status === "completed" ? "/mock/edit.mp4" : null, file_bytes: status === "completed" ? 1_200_000 : null };
  };
  return {
    info: () => wait({ limits: LIMITS, jobs: [...jobs.values()].map(view).reverse() }),
    sources: () => wait<EditSources>({ uploads: [...uploads], studio_clips: [] }),
    async upload(file: File, onProgress?: (p: number) => void) {
      for (const p of [0.3, 0.7, 1]) { onProgress?.(p); await wait(null, 120); }
      const u: EditUpload = {
        upload_id: `vu_${Math.random().toString(16).slice(2).padEnd(24, "0").slice(0, 24)}`, name: file.name, bytes: file.size,
        duration_seconds: 20, width: 1280, height: 720, has_audio: true, expires_at: new Date(Date.now() + 864e5).toISOString(),
      };
      uploads.unshift(u);
      return u;
    },
    async create(body: EditRequest) {
      const prev = keys.get(body.idempotency_key);
      if (prev) { const j = jobs.get(prev); if (j) return { ...view(j), idempotent_replay: true }; }
      if (!body.clips.length) throw new EditError(editMessage("clips_required"), 400, "clips_required", {});
      const eff = body.clips.reduce((s, c) => s + (c.end - c.start) / c.speed, 0);
      const td = body.transition.type === "none" ? 0 : (body.transition.duration ?? 1);
      const id = `ve_${Math.random().toString(16).slice(2).padEnd(24, "0").slice(0, 24)}`;
      const now = new Date().toISOString();
      const j = {
        id, status: "queued" as EditStatus, format: body.output.format, clips: body.clips.length,
        transition: { type: body.transition.type, duration: td }, output_seconds: Math.round((eff - td * (body.clips.length - 1)) * 1000) / 1000,
        error: null, created_at: now, updated_at: now, file_url: null, file_bytes: null, startedAt: Date.now(), pip: !!body.pip, audio: !!body.audio,
      };
      jobs.set(id, j); keys.set(body.idempotency_key, id);
      return wait(view(j));
    },
    async transcribe(source: EditSource, language: TranscribeLang) {
      const id = `vt_${Math.random().toString(16).slice(2).padEnd(24, "0").slice(0, 24)}`; const now = new Date().toISOString();
      const t = { transcript_id: id, status: "queued" as const, language, error: null, segments: null, created_at: now, updated_at: now, startedAt: Date.now() };
      void source; transcripts.set(id, t);
      return wait<EditTranscript>({ ...t });
    },
    transcript: async (id: string) => {
      const t = transcripts.get(id); if (!t) throw new EditError(editMessage("not_found"), 404, "not_found", {});
      const age = Date.now() - t.startedAt; const done = age > 1500;
      const segments = done ? [{ start: 0.5, end: 3, text: "ברוכים הבאים לסרטון" }, { start: 3.5, end: 7, text: "היום נדבר על עריכה" }, { start: 8, end: 12, text: "קודם כל חותכים את הקטע" }] : null;
      return wait<EditTranscript>({ ...t, status: done ? "completed" : "processing", segments }, 80);
    },
    get: async (id: string) => { const j = jobs.get(id); if (!j) throw new EditError(editMessage("not_found"), 404, "not_found", {}); return wait(view(j), 80); },
    cancel: async (id: string) => { const j = jobs.get(id); if (!j) throw new EditError(editMessage("not_found"), 404, "not_found", {}); j.status = "cancelled"; return wait(view(j), 80); },
  };
})();
