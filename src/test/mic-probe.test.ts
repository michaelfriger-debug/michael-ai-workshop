import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { micErrorMessage, probeMicrophone } from "@/lib/mic-probe";

type Track = {
  stop: ReturnType<typeof vi.fn>;
  readyState: string;
  muted: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};
const track = (o: Partial<Track> = {}): Track => ({
  stop: vi.fn(),
  readyState: "live",
  muted: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  ...o,
});
const stream = (tracks: Track[]) => ({ getTracks: () => tracks, getAudioTracks: () => tracks });
const setGum = (fn: unknown) =>
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: fn === undefined ? undefined : { getUserMedia: fn },
  });
const setPerm = (state: string | null) =>
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: state === null ? undefined : { query: vi.fn(async () => ({ state })) },
  });
const err = (name: string) => Object.assign(new Error(name), { name });

describe("probeMicrophone", () => {
  beforeEach(() => setPerm(null));
  afterEach(() => {
    vi.useRealTimers();
    setPerm(null);
  });

  it("opens a real audio stream and closes every track before resolving", async () => {
    const t = track();
    const gum = vi.fn(async () => stream([t]));
    setGum(gum);
    await expect(probeMicrophone()).resolves.toBeUndefined();
    expect(gum).toHaveBeenCalledWith({ audio: true });
    expect(t.stop).toHaveBeenCalledTimes(1);
  });
  it("works with permission already 'granted' (still opens the stream)", async () => {
    setPerm("granted");
    const gum = vi.fn(async () => stream([track()]));
    setGum(gum);
    await probeMicrophone();
    expect(gum).toHaveBeenCalledTimes(1);
  });
  it("'denied' permission: clear message, the stream is never opened", async () => {
    setPerm("denied");
    const gum = vi.fn();
    setGum(gum);
    await expect(probeMicrophone()).rejects.toThrow("הרשאת מיקרופון");
    expect(gum).not.toHaveBeenCalled();
  });
  it("no getUserMedia: unsupported message", async () => {
    setGum(undefined);
    await expect(probeMicrophone()).rejects.toThrow("לא תומך");
  });
  it.each([
    ["NotAllowedError", "הרשאת מיקרופון"],
    ["SecurityError", "הרשאת מיקרופון"],
    ["NotFoundError", "לא נמצא מיקרופון"],
    ["OverconstrainedError", "לא נמצא מיקרופון"],
    ["NotReadableError", "תפוס או לא זמין"],
    ["AbortError", "הופסקה"],
    ["WeirdError", "לא ניתן לפתוח"],
  ])("getUserMedia %s -> specific Hebrew message", async (name, text) => {
    setGum(
      vi.fn(async () => {
        throw err(name);
      }),
    );
    await expect(probeMicrophone()).rejects.toThrow(text);
  });
  it("stream with no audio tracks -> not found, and nothing left open", async () => {
    setGum(vi.fn(async () => stream([])));
    await expect(probeMicrophone()).rejects.toThrow("לא נמצא מיקרופון");
  });
  it("track already ended -> disconnected message; tracks are still stopped", async () => {
    const t = track({ readyState: "ended" });
    setGum(vi.fn(async () => stream([t])));
    await expect(probeMicrophone()).rejects.toThrow("נותק");
    expect(t.stop).toHaveBeenCalledTimes(1);
  });
  it("track stays muted past the grace period -> muted message; stopped", async () => {
    vi.useFakeTimers();
    const t = track({ muted: true });
    setGum(vi.fn(async () => stream([t])));
    const p = probeMicrophone();
    const caught = p.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(600);
    expect(((await caught) as Error).message).toContain("מושתק");
    expect(t.stop).toHaveBeenCalledTimes(1);
  });
  it("track that unmutes within the grace period passes", async () => {
    vi.useFakeTimers();
    const t = track({ muted: true });
    t.addEventListener.mockImplementation((ev: string, cb: () => void) => {
      if (ev === "unmute")
        setTimeout(() => {
          t.muted = false;
          cb();
        }, 100);
    });
    setGum(vi.fn(async () => stream([t])));
    const p = probeMicrophone();
    await vi.advanceTimersByTimeAsync(200);
    await expect(p).resolves.toBeUndefined();
    expect(t.stop).toHaveBeenCalledTimes(1);
  });
  it("a second probe after the first opens a fresh stream (no leftover state; WebRTC/SDK opens its own after this)", async () => {
    const a = track(),
      b = track();
    const gum = vi
      .fn()
      .mockResolvedValueOnce(stream([a]))
      .mockResolvedValueOnce(stream([b]));
    setGum(gum);
    await probeMicrophone();
    await probeMicrophone();
    expect(a.stop).toHaveBeenCalledTimes(1);
    expect(b.stop).toHaveBeenCalledTimes(1);
  });
  it("micErrorMessage tolerates non-Error values", () => {
    expect(micErrorMessage(undefined)).toContain("לא ניתן");
    expect(micErrorMessage("x")).toContain("לא ניתן");
  });
});
