import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/video";
import { getVideo } from "@/lib/api";

vi.mock("@/components/app/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/components/app/SequenceBuilder", () => ({ SequenceBuilder: () => null }));
vi.mock("@/components/app/CreateTabs", () => ({ CreateTabs: () => null }));
vi.mock("@/lib/api", () => ({
  getVideo: vi.fn(async (id: string) => ({ id, status: "completed", url: "/refreshed.mp4" })),
  getVideoModels: vi.fn(async () => []),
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