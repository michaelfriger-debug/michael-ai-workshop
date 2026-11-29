import type { VideoModel } from "@/lib/api";

// Fixed catalog example only; never a claim that the VPS supports these models.
export const lipSyncCatalogDemo: VideoModel[] = [
  { id: "heygen/heygen-avatar-6-turbo", name: "HeyGen Avatar 6 Turbo", supported_resolutions: ["1080p", "2K"], pricing_skus: { duration_seconds_1080p: "0.05", duration_seconds_2k: "0.0875" } },
  { id: "heygen/heygen-avatar-6", name: "HeyGen Avatar 6", supported_resolutions: ["1080p", "2K"], pricing_skus: { duration_seconds_1080p: "0.1", duration_seconds_2k: "0.145" } },
  { id: "heygen/avatar-iv", name: "HeyGen Avatar IV", supported_resolutions: ["720p", "1080p"], pricing_skus: { duration_seconds: "0.05" } },
];