import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareServerSpeech, splitServerSpeech } from "@/lib/serverSpeech";
import { useServerSpeech } from "@/hooks/use-server-speech";

const toastFn = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastFn }));

class FakeAudio {
  static all: FakeAudio[] = [];
  src = ""; onended: (() => void) | null = null; onerror: (() => void) | null = null;
  paused = true;
  constructor() { FakeAudio.all.push(this); }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}
const spoken: string[] = [];
beforeEach(() => {
  FakeAudio.all = []; spoken.length = 0; toastFn.mockClear();
  vi.stubGlobal("Audio", FakeAudio);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("SpeechSynthesisUtterance", class { onend: (() => void) | null = null; constructor(public text: string) {} });
  vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), getVoices: () => [], speak: (u: { text: string; onend: () => void }) => { spoken.push(u.text); setTimeout(() => u.onend(), 0); } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const ok = () => new Response(new Blob(["mp3"], { type: "audio/mpeg" }), { status: 200 });
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

describe("server speech text", () => {
  it("removes code blocks and links", () => {
    expect(prepareServerSpeech("שלום. ```js\nx()\n``` ראה [כאן](https://a.b) ו-https://x.y/z סוף.")).toBe("שלום. ראה כאן ו- סוף.");
  });
  it("trims to at most 600 chars at a sentence end", () => {
    const t = prepareServerSpeech("משפט ארוך מאוד כאן. ".repeat(60));
    expect(t.length).toBeLessThanOrEqual(600);
    expect(t.endsWith(".")).toBe(true);
  });
  it("splits into first sentence and the rest", () => {
    expect(splitServerSpeech("ראשון. שני. שלישי.")).toEqual(["ראשון.", "שני. שלישי."]);
    expect(splitServerSpeech("רק אחד.")).toEqual(["רק אחד."]);
  });
});

describe("useServerSpeech", () => {
  it("sends both requests at once and plays them in order", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(ok()));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useServerSpeech());
    let done = false;
    act(() => { void result.current.speak("ראשון. שני.").then(() => { done = true; }); });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const audio = FakeAudio.all[0]!;
    act(() => audio.onended?.());
    await flush();
    expect(done).toBe(false);
    act(() => audio.onended?.());
    await flush();
    expect(done).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
  it("falls back to browser speech with one daily_limit toast", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: "daily_limit" }), { status: 429 }))));
    const { result } = renderHook(() => useServerSpeech());
    await act(async () => { await result.current.speak("שלום."); });
    await act(async () => { await result.current.speak("שוב."); });
    expect(spoken).toEqual(["שלום.", "שוב."]);
    expect(toastFn).toHaveBeenCalledTimes(1);
    expect(toastFn).toHaveBeenCalledWith("המכסה היומית של הקול נגמרה, עובר לקול הרגיל");
  });
  it("falls back after 20 seconds without a reply", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))))));
    const { result } = renderHook(() => useServerSpeech());
    act(() => { void result.current.speak("איטי."); });
    await act(async () => { await vi.advanceTimersByTimeAsync(19_000); });
    expect(spoken).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
    expect(spoken).toEqual(["איטי."]);
  });
  it("stop aborts open requests and pauses audio", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_u: string, init: RequestInit) => { signal = init.signal ?? undefined; return new Promise(() => {}); }));
    const { result } = renderHook(() => useServerSpeech());
    act(() => { void result.current.speak("שלום."); });
    act(() => result.current.stop());
    expect(signal?.aborted).toBe(true);
    await flush();
    expect(spoken).toEqual([]);
  });
});

describe("persona voices", () => {
  it("sends only the persona name with each part, never a voice id; no persona keeps the old body", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, o: { body: string }) => { bodies.push(JSON.parse(o.body)); return new Response("x", { status: 503 }); }));
    const { result } = renderHook(() => useServerSpeech());
    void result.current.speak("שלום", { persona: "skeptic" });
    void result.current.speak("שלום");
    await new Promise((r) => setTimeout(r, 30));
    expect(bodies).toContainEqual({ text: "שלום", persona: "skeptic" });
    expect(bodies).toContainEqual({ text: "שלום" });
    expect(JSON.stringify(bodies)).not.toMatch(/[A-Za-z0-9]{20}/);
  });
});

describe("full War Room verdict", () => {
  it("chunks long text into server-sized pieces without losing words", async () => {
    const { chunkServerSpeech } = await import("@/lib/serverSpeech");
    const long = Array.from({ length: 40 }, (_, i) => `משפט מספר ${i} עם קצת מילים.`).join(" ");
    const pieces = chunkServerSpeech(splitServerSpeech(prepareServerSpeech(long, 2000)));
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(580);
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(prepareServerSpeech(long, 2000).replace(/\s+/g, " "));
  });
  it("default callers keep the old 600-char behaviour", () => {
    const long = "א".repeat(5) + ". " + "ב ".repeat(800);
    expect(prepareServerSpeech(long).length).toBeLessThanOrEqual(600);
  });
});
