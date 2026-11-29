import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VideoAudioStudio } from "@/components/app/VideoAudioStudio";
import { DEFAULT_AUDIO_SETTINGS, sampleBeatCuts, validateAudioDemo, validateAudioFile } from "@/lib/videoAudio";
import { audioDemo } from "@/mocks/videoAudio";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("chapter-3 preparation", () => {
  it("requires both visual and audio sources for lip sync", () => {
    expect(validateAudioDemo("lip", DEFAULT_AUDIO_SETTINGS, { visual: true, audio: false })).not.toBeNull();
    expect(validateAudioDemo("lip", DEFAULT_AUDIO_SETTINGS, { visual: false, audio: true })).not.toBeNull();
    expect(validateAudioDemo("lip", DEFAULT_AUDIO_SETTINGS, { visual: true, audio: true })).toBeNull();
  });
  it("requires explicit voice permission and a script for cloning", () => {
    const settings = { ...DEFAULT_AUDIO_SETTINGS, script: "שלום" };
    const inputs = { visual: false, audio: true };
    expect(validateAudioDemo("clone", settings, inputs)).not.toBeNull();
    expect(validateAudioDemo("clone", { ...settings, consent: true }, inputs)).toBeNull();
    expect(validateAudioDemo("clone", { ...settings, consent: true, script: " " }, inputs)).not.toBeNull();
  });
  it("bounds demo music duration and rejects invalid numbers", () => {
    for (const duration of [2, 181, NaN]) expect(validateAudioDemo("music", { ...DEFAULT_AUDIO_SETTINGS, duration }, { visual: false, audio: false })).not.toBeNull();
    for (const duration of [3, 180]) expect(validateAudioDemo("music", { ...DEFAULT_AUDIO_SETTINGS, duration }, { visual: false, audio: false })).toBeNull();
  });
  it("only accepts the correct media types and demo size", () => {
    expect(validateAudioFile({ type: "audio/wav", size: 25 * 1024 * 1024 }, "audio")).toBeNull();
    expect(validateAudioFile({ type: "audio/wav", size: 25 * 1024 * 1024 + 1 }, "audio")).not.toBeNull();
    expect(validateAudioFile({ type: "image/png", size: 10 }, "visual", true)).not.toBeNull();
    expect(validateAudioFile({ type: "video/mp4", size: 10 }, "visual", true)).toBeNull();
    expect(validateAudioFile({ type: "text/plain", size: 10 }, "audio")).not.toBeNull();
  });
  it("requires at least one denoise operation", () => {
    expect(validateAudioDemo("denoise", { ...DEFAULT_AUDIO_SETTINGS, noise: false, echo: false, isolate: false }, { visual: false, audio: true })).not.toBeNull();
    expect(validateAudioDemo("denoise", DEFAULT_AUDIO_SETTINGS, { visual: false, audio: true })).toBeNull();
  });
  it("places sample cuts on every fourth beat without a cut at the end", () => {
    expect(sampleBeatCuts(audioDemo.beats, 4, 8)).toEqual([2, 4, 6]);
    expect(sampleBeatCuts(audioDemo.beats, 0, 8)).toEqual([]);
  });
  it("prepares music locally without issuing a processing request", () => {
    vi.stubEnv("VITE_USE_MOCKS", "true");
    const request = vi.fn(() => Promise.reject(new Error("Unexpected processing request")));
    vi.stubGlobal("fetch", request);
    render(<VideoAudioStudio />);
    fireEvent.click(screen.getByRole("tab", { name: "מוזיקה מקורית" }));
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "הכן הגדרות" }));
    expect(screen.getByRole("button", { name: "הורד הגדרות" })).toBeEnabled();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "אפס" }));
    expect(screen.getByRole("spinbutton")).toHaveValue(30);
    expect(screen.queryByRole("button", { name: "הורד הגדרות" })).toBeNull();
  });
});