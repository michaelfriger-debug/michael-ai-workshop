import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/video";
import { createVideo, getVideo } from "@/lib/api";

vi.mock("@/components/app/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/components/app/SequenceBuilder", () => ({ SequenceBuilder: () => null }));
vi.mock("@/components/app/CreateTabs", () => ({ CreateTabs: () => null }));
vi.mock("@/lib/api", () => ({
  isMockMode: () => true,
  getVideo: vi.fn(async (id: string) => ({ id, status: "completed", url: "/refreshed.mp4" })),
  getVideoModels: vi.fn(async () => [{ id: "demo", name: "Demo", supported_aspect_ratios: ["16:9"], supported_frame_images: ["first_frame"] }]),
  videoJobUrl: (job: { url?: string }) => job.url,
  videoPricePerSecond: () => null,
  STORY_VOICES: [],
  createVideo: vi.fn(),
}));

afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

describe("restoring saved videos", () => {
  it.each([
    { name: "missing", url: undefined, expiresAt: undefined },
    { name: "expired", url: "/old.mp4", expiresAt: 1 },
  ])("refreshes a $name link on the first page load and persists the download", async ({ url, expiresAt }) => {
    localStorage.setItem("michael-ai-videos", JSON.stringify([{
      id: "saved-video", status: "completed", prompt: "Saved video", modelName: "Model",
      createdAt: 1, duration: 4, estimate: null, url, expiresAt,
    }]));
    const Component = Route.options.component;
    if (!Component) throw new Error("Video page component missing");
    const { container, getByRole } = render(<Component />);
    await waitFor(() => expect(getByRole("link", { name: "הורד סרטון" }).getAttribute("href")).toBe("/refreshed.mp4"));
    expect(getVideo).toHaveBeenCalledWith("saved-video");
    expect(container.querySelector("video")?.getAttribute("src")).toBe("/refreshed.mp4");
    expect(JSON.parse(localStorage.getItem("michael-ai-videos") || "[]")[0].url).toBe("/refreshed.mp4");
  });
});

describe("advanced generation remains frontend-only", () => {
  it("prepares the final description and plays a fixed sample without creating a server job", async () => {
    const Component = Route.options.component;
    if (!Component) throw new Error("Video page component missing");
    const { getByLabelText, getByRole, getByText, container } = render(<Component />);
    await waitFor(() => expect(getByRole("button", { name: "צור סרטון" })).not.toBeDisabled());
    fireEvent.change(getByLabelText("תיאור"), { target: { value: "A beach" } });
    fireEvent.click(getByRole("button", { name: "סיבוב רחפן" }));
    fireEvent.click(getByRole("button", { name: "הצג הדגמה" }));
    expect(getByText("A beach. Smooth drone orbit around the subject")).toBeTruthy();
    expect(container.querySelector("video")?.getAttribute("src")).toContain("demo-video.mp4");
    expect(createVideo).not.toHaveBeenCalled();
    expect(localStorage.getItem("michael-ai-videos")).toBeNull();
  });
});