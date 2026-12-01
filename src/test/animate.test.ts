import { describe, expect, it } from "vitest";
import { estimatePrice, readStudio, resolutionsFor, errorMessage } from "@/lib/animate";
const m = { id: "a", name: "A", durations: [5, 10], resolutions: ["720p", "1080p", "4K"], aspect_ratios: ["16:9"], price_per_second_usd: { "1080p": 0.15 }, image_fee_usd: 0.1 };
describe("animate", () => {
  it("price = duration × per-second + image fee, 2 decimals", () => expect(estimatePrice(m, 10, "1080p")).toBe(1.6));
  it("only 1080p/4K offered", () => expect(resolutionsFor(m)).toEqual(["1080p", "4K"]));
  it("missing block or unknown default model → unavailable", () => {
    expect(readStudio({})).toBeNull();
    expect(readStudio({ studio: { image_to_video: { enabled: true, max_image_bytes: 1, defaults: { model: "x" }, models: [m] } } })).toBeNull();
  });
  it("401 → reconnect", () => expect(errorMessage(undefined, 401)).toBe("צריך להתחבר מחדש"));
});
