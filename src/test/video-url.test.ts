import { describe, expect, it } from "vitest";
import { videoJobUrl, type VideoJob } from "@/lib/api";

describe("videoJobUrl", () => {
  const base: VideoJob = { id: "v1", status: "completed" };

  it("takes the first url of the urls array", () => {
    expect(videoJobUrl({ ...base, urls: ["https://x/a.mp4", "https://x/b.mp4"] })).toBe("https://x/a.mp4");
  });

  it("falls back to a single url field when the server returns no array", () => {
    expect(videoJobUrl({ ...base, url: "https://x/a.mp4" })).toBe("https://x/a.mp4");
  });

  it("returns undefined when neither is present", () => {
    expect(videoJobUrl(base)).toBeUndefined();
  });

  it("prefers the urls array over the single url field", () => {
    expect(videoJobUrl({ ...base, urls: ["https://x/arr.mp4"], url: "https://x/single.mp4" })).toBe("https://x/arr.mp4");
  });
});
