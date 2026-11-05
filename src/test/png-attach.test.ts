import { afterEach, describe, expect, it, vi } from "vitest";
import { isPngBytes } from "@/components/app/FileAttach";
import { chatTeamBot } from "@/lib/api";

describe("PNG attach for direct bot chat", () => {
  afterEach(() => vi.restoreAllMocks());

  it("accepts a real PNG signature and rejects text", () => {
    expect(isPngBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(true);
    expect(isPngBytes(new TextEncoder().encode("hello world"))).toBe(false);
  });

  it("sends the image separately from text with publication_approved false", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await chatTeamBot("chart-artist", "מה הכותרת?", undefined, [{ name: "c.png", type: "image/png", dataUrl: "data:image/png;base64,AAAA", publication_approved: false }]);
    const body = JSON.parse(String((f.mock.calls[0]![1] as RequestInit).body));
    expect(body.text).toBe("מה הכותרת?");
    expect(body.images).toHaveLength(1);
    expect(body.images[0].publication_approved).toBe(false);
  });

  it("keeps the old body when no image is attached", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await chatTeamBot("b1", "שלום");
    expect(JSON.parse(String((f.mock.calls[0]![1] as RequestInit).body))).toEqual({ text: "שלום" });
  });
});
