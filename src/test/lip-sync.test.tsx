import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LipSyncStudio } from "@/components/app/LipSyncStudio";
import { DEFAULT_LIP_SYNC, audioReferenceModels, lipSyncEstimate, selectedAudioRange } from "@/lib/lipSync";
import { lipSyncCatalogDemo } from "@/mocks/lipSync";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("lip-sync preparation safety", () => {
  it("defaults to Avatar 6 Turbo, 10 seconds and 1080p", () => {
    expect(DEFAULT_LIP_SYNC).toEqual({ model: "heygen/heygen-avatar-6-turbo", resolution: "1080p", start: 0, duration: 10 });
  });
  it("estimates Turbo 1080p at $0.50 for 10s and $12 for 240s", () => {
    const model = lipSyncCatalogDemo.find((entry) => entry.id === DEFAULT_LIP_SYNC.model);
    expect(lipSyncEstimate(model, "1080p", 10)).toBe(0.5);
    expect(lipSyncEstimate(model, "1080p", 240)).toBe(12);
  });
  it("estimates Turbo 2K at $0.875 for 10s and $21 for 240s", () => {
    const model = lipSyncCatalogDemo.find((entry) => entry.id === DEFAULT_LIP_SYNC.model);
    expect(lipSyncEstimate(model, "2K", 10)).toBe(0.875);
    expect(lipSyncEstimate(model, "2K", 240)).toBe(21);
  });
  it("keeps full tracks intact without an inferred limit", () => {
    expect(selectedAudioRange(240, 30, 10, true)).toEqual({ start: 0, duration: 240 });
  });
  it("accepts adjustable trial offsets and rejects out-of-bounds segments", () => {
    expect(selectedAudioRange(240, 45, 12, false)).toEqual({ start: 45, duration: 12 });
    expect(selectedAudioRange(240, 235, 10, false)).toBeNull();
    expect(selectedAudioRange(240, -1, 10, false)).toBeNull();
    expect(selectedAudioRange(240, 0, NaN, false)).toBeNull();
  });
  it("does not confuse generated sound with audio input or add unavailable models", () => {
    expect(audioReferenceModels([{ id: "heygen/heygen-video-1", name: "Video", generate_audio: true }])).toEqual([]);
    expect(audioReferenceModels([lipSyncCatalogDemo[0]].filter((model) => model !== undefined))).toHaveLength(1);
  });
  it("does not invent an estimate when price is missing", () => {
    expect(lipSyncEstimate({ id: DEFAULT_LIP_SYNC.model, name: "Turbo" }, "1080p", 10)).toBeNull();
  });
  it("allows preparation but never submits paid processing", async () => {
    vi.stubEnv("VITE_USE_MOCKS", "true");
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    render(<LipSyncStudio visual={null} audio={null} />);
    await waitFor(() => expect(screen.getByLabelText("מודל סנכרון שפתיים")).toHaveValue(DEFAULT_LIP_SYNC.model));
    expect(screen.getByLabelText("משך ניסיון בשניות")).toHaveValue(10);
    expect(screen.getByLabelText("רזולוציית סנכרון שפתיים")).toHaveValue("1080p");
    fireEvent.change(screen.getByLabelText("נקודת התחלה בשניות"), { target: { value: "45" } });
    fireEvent.click(screen.getByLabelText("השיר המלא"));
    const submit = screen.getByRole("button", { name: /אישור עלות והפעלה/ });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(request).not.toHaveBeenCalled();
  });
});