// Backend calls for /animate (image → video). Relative /api URLs with cookies; mock mode uses src/mocks/animate.
import { mockAnimateCatalog, MOCK_DEMO_VIDEO, MOCK_FULL_FLOW } from "@/mocks/animate";

/** Demo data only on Lovable preview hosts; every other host (e.g. michael1986.com) always uses the real server, errors included. */
export function isAnimateMockHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h.endsWith("lovable.app") || h.endsWith("lovableproject.com");
}
export function isMockMode(): boolean {
  return typeof window !== "undefined" && isAnimateMockHost(window.location.hostname);
}

export interface I2VJob {
  id: string; status: string; kind?: string; prompt?: string; progress?: number | null;
  file_url?: string; thumbnail_url?: string; created_at?: string | number;
  video?: { duration_seconds?: number; resolution?: string; aspect_ratio?: string };
  usage?: { estimated_cost?: number | undefined; cap?: number | undefined; actual_cost?: number | null; over_estimate?: boolean };
  model?: string;
}
export class AnimateError extends Error {
  constructor(public code: string | undefined, public status: number | undefined, public body: Record<string, unknown> = {}) { super(code ?? "error"); }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try { res = await fetch(path, { credentials: "include", ...init }); }
  catch { throw new AnimateError("network", undefined); }
  let body: Record<string, unknown> = {};
  try { body = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const e = body["error"];
    throw new AnimateError(typeof e === "string" ? e : (e as { code?: string } | undefined)?.code, res.status, body);
  }
  return body as T;
}
const json = (b: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

// ---- mock state (preview only) ----
const mockJobs = new Map<string, I2VJob & { t0?: number }>();
const mockTick = (j: I2VJob & { t0?: number }): I2VJob => {
  if (j.status === "processing" && j.t0) {
    const p = Math.min(1, (Date.now() - j.t0) / 12000);
    j.progress = Math.round(p * 100);
    if (p >= 1) Object.assign(j, { status: "completed", file_url: MOCK_DEMO_VIDEO, usage: { ...j.usage, actual_cost: j.usage?.estimated_cost ?? null } });
  }
  return { ...j };
};

export async function getAnimateCatalog(): Promise<unknown> {
  if (isMockMode()) return mockAnimateCatalog;
  return call("/api/videos/models", { cache: "no-store" });
}
export async function uploadAnimateImage(blob: Blob, type: string): Promise<string> {
  if (isMockMode()) return "mock-upload-" + Math.random().toString(36).slice(2);
  const r = await call<{ upload_id: string }>("/api/videos/uploads", { method: "POST", headers: { "Content-Type": type }, body: blob });
  return r.upload_id;
}
export interface QuoteBody {
  mode: "image_to_video"; model: string; prompt: string; duration_seconds: number; resolution: string;
  aspect_ratio: string; visual_image: { upload_id: string }; idempotency_key: string;
}
export async function quoteAnimate(b: QuoteBody, priceHint: number | null): Promise<I2VJob> {
  if (isMockMode()) {
    const id = "mock-" + b.idempotency_key.slice(0, 8);
    const j = mockJobs.get(id) ?? { id, status: "quoted", kind: "image_to_video", prompt: b.prompt, model: b.model, created_at: Date.now(),
      video: { duration_seconds: b.duration_seconds, resolution: b.resolution, aspect_ratio: b.aspect_ratio },
      usage: { estimated_cost: priceHint ?? 0, cap: mockAnimateCatalog.studio.image_to_video.cap_usd, actual_cost: null } };
    mockJobs.set(id, j); return { ...j };
  }
  return call("/api/videos", json(b));
}
export async function confirmAnimate(id: string, cost: number): Promise<I2VJob> {
  if (isMockMode()) {
    if (!MOCK_FULL_FLOW) throw new AnimateError("generation_disabled", 403, { error: "generation_disabled" });
    const j = mockJobs.get(id)!; Object.assign(j, { status: "processing", progress: 0, t0: Date.now() }); return mockTick(j); }
  return call(`/api/videos/${encodeURIComponent(id)}/confirm`, json({ confirm_estimated_cost: cost }));
}
export async function cancelAnimate(id: string): Promise<void> {
  if (isMockMode()) { const j = mockJobs.get(id); if (j) j.status = "cancelled"; return; }
  await call(`/api/videos/${encodeURIComponent(id)}/cancel`, { method: "POST" });
}
export async function getAnimateJob(id: string): Promise<I2VJob> {
  if (isMockMode()) { const j = mockJobs.get(id); if (!j) throw new AnimateError("not_found", 404); return mockTick(j); }
  return call(`/api/videos/${encodeURIComponent(id)}`, { cache: "no-store" });
}
export async function listAnimateJobs(): Promise<I2VJob[]> {
  if (isMockMode()) return [...mockJobs.values()].map(mockTick).reverse();
  const r = await call<{ data?: I2VJob[]; jobs?: I2VJob[] } | I2VJob[]>("/api/videos?limit=30", { cache: "no-store" });
  return Array.isArray(r) ? r : r.data ?? r.jobs ?? [];
}
