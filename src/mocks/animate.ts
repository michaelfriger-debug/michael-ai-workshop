import demoVideo from "@/assets/demo-video.mp4";
// Sample catalog + job flow for preview (mock) mode only. Shape and values mirror the real server.
export const mockAnimateCatalog = {
  studio: { image_to_video: {
    enabled: false, cap_usd: 4, max_image_bytes: 7340032, image_types: ["image/jpeg", "image/png"],
    defaults: { model: "google/veo-3.1", resolution: "1080p", duration_seconds: 8, aspect_ratio: "16:9" },
    models: [{ id: "google/veo-3.1", name: "Veo 3.1", durations: [4, 6, 8], resolutions: ["720p", "1080p", "4K"],
      aspect_ratios: ["16:9", "9:16"], price_per_second_usd: { "720p": 0.2, "1080p": 0.2, "4K": 0.4 }, image_fee_usd: 0 }],
  } },
};
/** Internal switch: false = confirm returns generation_disabled like the server today; true = demo the full flow. */
export const MOCK_FULL_FLOW = false;
export const MOCK_DEMO_VIDEO = demoVideo;
