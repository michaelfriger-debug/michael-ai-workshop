import { describe, expect, it } from "vitest";
import { composeGenerationPrompt, EMPTY_GENERATION, hasGenerationSettings, validateGenerationImage } from "@/lib/videoGeneration";

describe("video generation demo settings", () => {
  it("keeps the existing prompt unchanged without advanced settings", () => {
    expect(composeGenerationPrompt("  A beach  ", EMPTY_GENERATION)).toBe("A beach");
    expect(hasGenerationSettings(EMPTY_GENERATION)).toBe(false);
  });
  it("combines camera, visual style and lighting into the complete description", () => {
    expect(composeGenerationPrompt("A beach", { ...EMPTY_GENERATION, camera: "orbit", style: "cinematic", lighting: "golden" })).toBe("A beach. Smooth drone orbit around the subject. Cinematic film photography. Warm golden-hour sunlight");
  });
  it("preserves character identity with optional clothing", () => {
    const settings = { ...EMPTY_GENERATION, character: { name: "person.png", dataUrl: "data:image/png;base64,AA" } };
    expect(composeGenerationPrompt("Portrait", settings)).toContain("Preserve the reference clothing as well.");
    expect(composeGenerationPrompt("Portrait", { ...settings, preserveClothing: false })).not.toContain("clothing");
  });
  it("adds an explicit final-frame transition", () => {
    expect(composeGenerationPrompt("Beach", { ...EMPTY_GENERATION, lastFrame: { name: "end.png", dataUrl: "data:image/png;base64,AA" } })).toContain("End the shot at the supplied final frame with a smooth continuous transition.");
  });
  it("accepts images up to the existing 5MB limit", () => {
    expect(validateGenerationImage({ type: "image/png", size: 5 * 1024 * 1024 })).toBeNull();
    expect(validateGenerationImage({ type: "image/png", size: 5 * 1024 * 1024 + 1 })).not.toBeNull();
  });
  it("rejects non-image references", () => {
    expect(validateGenerationImage({ type: "video/mp4", size: 10 })).not.toBeNull();
  });
});