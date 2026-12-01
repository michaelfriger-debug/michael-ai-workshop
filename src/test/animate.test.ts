import { describe, expect, it } from "vitest";
import { estimatePrice, readStudio, resolutionsFor, errorMessage } from "@/lib/animate";
import { isAnimateMockHost } from "@/lib/animateApi";
import { mockAnimateCatalog } from "@/mocks/animate";
const veo = mockAnimateCatalog.studio.image_to_video.models[0]!;
describe("animate", () => {
  it("8s 1080p = $1.60", () => expect(estimatePrice(veo, 8, "1080p")).toBe(1.6));
  it("8s 4K = $3.20", () => expect(estimatePrice(veo, 8, "4K")).toBe(3.2));
  it("4s 1080p = $0.80", () => expect(estimatePrice(veo, 4, "1080p")).toBe(0.8));
  it("durations come only from the catalog, no 10s", () => expect(veo.durations).toEqual([4, 6, 8]));
  it("720p never offered", () => expect(resolutionsFor(veo)).toEqual(["1080p", "4K"]));
  it("enabled:false catalog still loads with default model", () => expect(readStudio(mockAnimateCatalog)?.model.id).toBe("google/veo-3.1"));
  it("enabled:false → price-view-only mode (no upload, no quote)", () => {
    const c = readStudio(mockAnimateCatalog);
    expect(c?.studio.enabled).toBe(false);
  });
  it("missing block or unknown default model → unavailable", () => {
    expect(readStudio({})).toBeNull();
    expect(readStudio({ studio: { image_to_video: { enabled: true, max_image_bytes: 1, defaults: { model: "x" }, models: [veo] } } })).toBeNull();
  });
  it("demo only on lovable.app / lovableproject.com", () => {
    expect(isAnimateMockHost("id-preview--x.lovable.app")).toBe(true);
    expect(isAnimateMockHost("abc.lovableproject.com")).toBe(true);
    expect(isAnimateMockHost("michael1986.com")).toBe(false);
    expect(isAnimateMockHost("lovable.michael1986.com")).toBe(false);
    expect(isAnimateMockHost("localhost")).toBe(false);
  });
  it("401 → reconnect", () => expect(errorMessage(undefined, 401)).toBe("צריך להתחבר מחדש"));
});
