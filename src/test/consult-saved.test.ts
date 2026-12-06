import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ConsultError, savedDelete, savedContinue, savedList, savedSave } from "@/lib/api";
import { useDebateAutosave } from "@/hooks/use-debate-autosave";

const realHost = () => vi.stubGlobal("location", { ...window.location, hostname: "michael1986.com" });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

describe("saved debates (browser side)", () => {
  it("list passes search and sort; delete and continue always send confirm:true", async () => {
    realHost();
    const f = vi.fn(async () => json({ items: [], deleted: true, debateId: "db_1", saved: {} }));
    vi.stubGlobal("fetch", f);
    await savedList("מחיר 50%", "cost");
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/consult/saved?q=%D7%9E%D7%97%D7%99%D7%A8+50%25&sort=cost");
    await savedDelete("sd_0123456789abcdef01");
    await savedContinue("sd_0123456789abcdef01");
    for (const i of [1, 2]) {
      const init = (f.mock.calls[i] as unknown as [string, RequestInit])[1];
      expect(init.method).toBe("POST"); expect(JSON.parse(String(init.body))).toEqual({ confirm: true });
    }
  });
  it("a save is never retried by the request layer (the hook decides), and 409 carries the server version", async () => {
    realHost();
    const f = vi.fn(async () => json({ error: "version_conflict", version: 9 }, 409));
    vi.stubGlobal("fetch", f);
    const e = await savedSave("sd_0123456789abcdef01", { version: 3, lines: [], step: 0, status: "running" }).catch((x) => x);
    expect(e).toBeInstanceOf(ConsultError); expect(e.status).toBe(409); expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("autosave hook", () => {
  it("server without the feature (404): silent, no error badge, no retries", async () => {
    realHost();
    const f = vi.fn(async () => json({ error: "not_found" }, 404));
    vi.stubGlobal("fetch", f);
    const { result } = renderHook(() => useDebateAutosave());
    let id: string | null = "x";
    await act(async () => { id = await result.current.begin({ dilemma: "ד", intensity: "calm" }); });
    expect(id).toBeNull(); expect(result.current.state).toBe("off"); expect(f).toHaveBeenCalledTimes(1);
  });
  it("saves the latest snapshot once; a conflict stops saving and never overwrites", async () => {
    realHost();
    let version = 1; const bodies: { version: number; lines: unknown[] }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/consult/saved") return json({ id: "sd_0123456789abcdef01", version: 1, lines: [] }, 201);
      const b = JSON.parse(String(init?.body)); bodies.push(b);
      if (bodies.length === 2) return json({ error: "version_conflict", version: 7 }, 409);
      version += 1; return json({ saved: true, version });
    });
    vi.stubGlobal("fetch", f);
    const { result } = renderHook(() => useDebateAutosave());
    await act(async () => { await result.current.begin({ dilemma: "ד", intensity: "calm" }); });
    const line = (t: string) => ({ persona: "maverick" as const, round: 1, text: t });
    act(() => { result.current.schedule({ lines: [line("א")], step: 1, status: "running" }); result.current.schedule({ lines: [line("א"), line("ב")], step: 2, status: "running" }); });
    await waitFor(() => expect(result.current.state).toBe("saved"), { timeout: 3000 });
    expect(bodies.length).toBe(1); expect(bodies[0]!.lines.length).toBe(2);
    act(() => { result.current.schedule({ lines: [line("א"), line("ב"), line("ג")], step: 3, status: "running" }); });
    await waitFor(() => expect(result.current.state).toBe("conflict"), { timeout: 3000 });
    act(() => { result.current.schedule({ lines: [line("א"), line("ב"), line("ג"), line("ד")], step: 4, status: "running" }); });
    await new Promise((r) => setTimeout(r, 900));
    expect(bodies.length).toBe(2);
  });
});
