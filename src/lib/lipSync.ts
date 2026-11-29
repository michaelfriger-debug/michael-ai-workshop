import type { VideoModel } from "@/lib/api";

// Audio-reference support confirmed in each model's OpenRouter llms.txt.
// generate_audio is output capability, NOT audio input support.
export const AUDIO_REFERENCE_MODELS = new Set([
  "heygen/heygen-avatar-6-turbo", "heygen/heygen-avatar-6", "heygen/avatar-iv",
]);
export const DEFAULT_LIP_SYNC = {
  model: "heygen/heygen-avatar-6-turbo", resolution: "1080p", start: 0, duration: 10,
} as const;

export function audioReferenceModels(models: VideoModel[]): VideoModel[] {
  return models.filter((model) => AUDIO_REFERENCE_MODELS.has(model.id));
}

export function selectedAudioRange(total: number, start: number, duration: number, full: boolean) {
  if (!Number.isFinite(total) || total <= 0) return null;
  if (full) return { start: 0, duration: total };
  if (!Number.isFinite(start) || !Number.isFinite(duration) || start < 0 || duration <= 0 || start + duration > total) return null;
  return { start, duration };
}

export function lipSyncEstimate(model: VideoModel | undefined, resolution: string, seconds: number): number | null {
  if (!model || !AUDIO_REFERENCE_MODELS.has(model.id) || !Number.isFinite(seconds) || seconds <= 0) return null;
  const key = `duration_seconds_${resolution.toLowerCase()}`;
  const raw = model.pricing_skus?.[key] ?? model.pricing_skus?.['duration_seconds'];
  if (raw == null) return null;
  const rate = Number(raw);
  return Number.isFinite(rate) && rate >= 0 ? rate * seconds : null;
}