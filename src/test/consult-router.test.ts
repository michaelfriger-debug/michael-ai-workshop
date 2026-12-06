import { afterEach, describe, expect, it, vi } from "vitest";
import { ConsultError, consultStatus, consultTurn } from "@/lib/api";
import { consultRole } from "@/lib/warRoom";

const realHost = () => vi.stubGlobal("location", { ...window.location, hostname: "michael1986.com" });
const sse = (parts: string[]) => new Response(new ReadableStream({ start(c) { const e = new TextEncoder(); for (const p of parts) c.enqueue(e.encode(p)); c.close(); } }), { status: 200 });
const body = { debateId: "db_1", persona: "skeptic", role: "critique" as const, system: "s", user: "u" };
afterEach(() => { vi.unstubAllGlobals(); });

describe("consult router (browser side)", () => {
  it("roles: openings, crossfire, verdict, follow-ups", () => {
    expect(consultRole("maverick", 1)).toBe("opening");
    expect(consultRole("skeptic", 2)).toBe("critique");
    expect(consultRole("maverick", 3)).toBe("critique");
    expect(consultRole("strategist", 3)).toBe("verdict");
    expect(consultRole("strategist", 4)).toBe("followup");
  });
  it("router off, unreachable or erroring -> null (the existing path is used)", async () => {
    realHost();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: false }), { status: 200 })));
    expect(await consultStatus()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await consultStatus()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("net"); }));
    expect(await consultStatus()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: true, budgetUsd: 0.1, models: [] }), { status: 200 })));
    expect((await consultStatus())?.enabled).toBe(true);
  });
  it("turn: streams text, keeps the server's cost record, ignores meta in the text", async () => {
    realHost();
    const f = vi.fn(async () => sse([
      'data: {"consult":{"model":"google/gemini-3.6-flash","fallbackFrom":null}}\n\n',
      'data: {"choices":[{"delta":{"content":"של"}}]}\n\ndata: {"choices":[{"delta":{"content":"ום"}}]}\n\n',
      'data: {"consult":{"turnId":"tn_1","model":"google/gemini-3.6-flash","costUsd":0.0012,"costBasis":"actual","spentUsd":0.003}}\n\ndata: [DONE]\n\n',
    ]));
    vi.stubGlobal("fetch", f);
    const seen: string[] = [];
    const r = await consultTurn(body, (t) => seen.push(t));
    expect(r.text).toBe("שלום"); expect(seen.at(-1)).toBe("שלום");
    expect(r.meta).toMatchObject({ turnId: "tn_1", costUsd: 0.0012, costBasis: "actual", spentUsd: 0.003 });
    expect(f).toHaveBeenCalledTimes(1); // never retried from the browser
  });
  it("interrupted stream is an error (never shown as a finished reply)", async () => {
    realHost();
    vi.stubGlobal("fetch", vi.fn(async () => sse(['data: {"choices":[{"delta":{"content":"חצי"}}]}\n\n', 'data: {"consult":{"error":"interrupted","turnId":"tn_2"}}\n\n'])));
    await expect(consultTurn(body, () => {})).rejects.toThrow("נקטעה");
  });
  it("budget and locked-model refusals carry the details for an approval / switch action", async () => {
    realHost();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "budget_exceeded", available: 0.004, needed: 0.0165 }), { status: 402 })));
    const e1 = await consultTurn(body, () => {}).catch((e) => e);
    expect(e1).toBeInstanceOf(ConsultError); expect(e1.status).toBe(402); expect(e1.message).toContain("אפשר לאשר תוספת");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "locked_model_failed", model: "x-ai/grok-4.7", suggest: { model: "google/gemini-3.6-flash", label: "Gemini 3.6 Flash" } }), { status: 409 })));
    const e2 = await consultTurn(body, () => {}).catch((e) => e);
    expect(e2.info.suggest.model).toBe("google/gemini-3.6-flash"); expect(e2.message).toContain("לא הוחלף בלי אישורך");
  });
});
