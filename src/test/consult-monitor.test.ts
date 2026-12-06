import { afterEach, describe, expect, it, vi } from "vitest";
import { ConsultError, consultAckAlert, consultMonitor } from "@/lib/api";

const realHost = () => vi.stubGlobal("location", { ...window.location, hostname: "michael1986.com" });
afterEach(() => { vi.unstubAllGlobals(); });

describe("consult monitoring (browser side)", () => {
  it("loads the summary for the chosen period, no retry on failure", async () => {
    realHost();
    const f = vi.fn(async () => new Response(JSON.stringify({ days: 7, totals: { replies: 1 } }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const m = await consultMonitor(7);
    expect(m.days).toBe(7);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/consult/monitor?days=7");
  });
  it("not the owner (401) or another origin (403): a clear refusal, not a crash", async () => {
    realHost();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "auth" }), { status: 401 })));
    const e1 = await consultMonitor(7).catch((e) => e);
    expect(e1).toBeInstanceOf(ConsultError); expect(e1.status).toBe(401); expect(e1.message).toContain("למנהל");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "origin" }), { status: 403 })));
    const e2 = await consultMonitor(7).catch((e) => e);
    expect(e2.status).toBe(403); expect(e2.message).toContain("מקור");
  });
  it("acknowledge sends only the alert key", async () => {
    realHost();
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    await consultAckAlert("fail_streak:google/gemini-3.6-flash");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/consult/monitor/ack"); expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ key: "fail_streak:google/gemini-3.6-flash" });
  });
});
