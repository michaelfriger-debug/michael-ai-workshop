import demoVideo from "@/assets/demo-video.mp4";
// Sample catalog + job flow for preview (mock) mode only.
export const mockAnimateCatalog = {
  studio: { image_to_video: {
    enabled: true, cap_usd: 5, max_image_bytes: 10_000_000, image_types: ["image/jpeg", "image/png"],
    defaults: { model: "demo/i2v", resolution: "1080p", duration_seconds: 5, aspect_ratio: "16:9" },
    models: [{ id: "demo/i2v", name: "מודל לדוגמה", durations: [5, 10], resolutions: ["720p", "1080p", "4K"],
      aspect_ratios: ["16:9", "9:16"], price_per_second_usd: { "1080p": 0.15, "4K": 0.3 }, image_fee_usd: 0.1 }],
  } },
};
export const MOCK_DEMO_VIDEO = demoVideo;
