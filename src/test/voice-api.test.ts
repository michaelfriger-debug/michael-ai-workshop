import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, endVoiceSession, extendVoiceSession, pingVoiceSession, startVoiceSession } from "@/lib/api";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const real = () => { vi.stubEnv("VITE_USE_MOCKS", "false"); vi.stubGlobal("location", { hostname: "michael1986.com" }); };
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("voice api", () => {
  it("POSTs to /api/voice/session with no body, headers or secrets", async () => {
    real(); const f = reply(200, { signedUrl: "wss://a", maxSeconds: 600, remainingToday: 3 }); vi.stubGlobal("fetch", f);
    expect(await startVoiceSession()).toEqual({ signedUrl: "wss://a", maxSeconds: 600, remainingToday: 3, warnAfterSeconds: 1500, canExtend: false });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/voice/session"); expect(init.method).toBe("POST"); expect(init.body).toBeUndefined(); expect(init.headers).toBeUndefined();
  });
  it("maps server errors to Hebrew messages", async () => {
    real();
    for (const [st, code, txt] of [[409, "busy", "כבר פעילה"], [429, "daily_limit", "מגבלת"], [429, "cooldown", "המתן"], [503, "disabled", "עדיין לא הופעל"]] as const) {
      vi.stubGlobal("fetch", reply(st, { error: code }));
      const e = await startVoiceSession().catch((x) => x); expect(e).toBeInstanceOf(ApiError); expect((e as ApiError).message).toContain(txt); expect((e as ApiError).status).toBe(st);
    }
  });
  it("a 200 without a signed URL is an error; network failure is a Hebrew error", async () => {
    real(); vi.stubGlobal("fetch", reply(200, {})); await expect(startVoiceSession()).rejects.toBeInstanceOf(ApiError);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); })); await expect(startVoiceSession()).rejects.toThrow("אין חיבור");
  });
  it("mock/demo hosts never call the server; endVoiceSession never throws", async () => {
    vi.stubEnv("VITE_USE_MOCKS", "true"); const f = vi.fn(); vi.stubGlobal("fetch", f);
    await expect(startVoiceSession()).rejects.toThrow("רק באתר האמיתי"); await endVoiceSession(); expect(f).not.toHaveBeenCalled();
    real(); vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); })); await expect(endVoiceSession()).resolves.toBeUndefined();
  });
  it("ping: true/false from the server, null on network error or 5xx, false when the gateway refuses", async () => {
    real();
    vi.stubGlobal("fetch", reply(200, { active: true })); expect(await pingVoiceSession()).toBe(true);
    vi.stubGlobal("fetch", reply(200, { active: false })); expect(await pingVoiceSession()).toBe(false);
    vi.stubGlobal("fetch", reply(401, { error: "auth" })); expect(await pingVoiceSession()).toBe(false);
    vi.stubGlobal("fetch", reply(500, {})); expect(await pingVoiceSession()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); })); expect(await pingVoiceSession()).toBeNull();
  });
  it("extend: sends the explicit confirmation, returns the new total, maps refusals to Hebrew, never runs on demo hosts", async () => {
    real(); const f = reply(200, { ok: true, maxSeconds: 3600 }); vi.stubGlobal("fetch", f);
    expect(await extendVoiceSession()).toBe(3600);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/voice/extend"); expect(init.method).toBe("POST"); expect(JSON.parse(String(init.body))).toEqual({ confirm: true });
    for (const [st, code, txt] of [[403, "extend_disabled", "אינה מופעלת"], [409, "already_extended", "כבר הוארכה"], [409, "no_budget", "אין מספיק"]] as const) {
      vi.stubGlobal("fetch", reply(st, { error: code })); const e = await extendVoiceSession().catch((x) => x); expect((e as ApiError).message).toContain(txt);
    }
    vi.stubEnv("VITE_USE_MOCKS", "true"); const g = vi.fn(); vi.stubGlobal("fetch", g); await expect(extendVoiceSession()).rejects.toThrow("רק באתר האמיתי"); expect(g).not.toHaveBeenCalled();
  });
  it("budget errors have Hebrew messages", async () => {
    real(); for (const [code, txt] of [["daily_minutes", "מכסת הדקות להיום"], ["monthly_minutes", "לחודש"]] as const) {
      vi.stubGlobal("fetch", reply(429, { error: code })); const e = await startVoiceSession().catch((x) => x); expect((e as ApiError).message).toContain(txt);
    }
  });
  it("session may carry a WebRTC token, a signed URL or both; neither is an error", async () => {
    real();
    vi.stubGlobal("fetch", reply(200, { conversationToken: "t", signedUrl: "wss://a", maxSeconds: 180 }));
    expect(await startVoiceSession()).toMatchObject({ conversationToken: "t", signedUrl: "wss://a" });
    vi.stubGlobal("fetch", reply(200, { conversationToken: "t", maxSeconds: 180 }));
    expect(await startVoiceSession()).toMatchObject({ conversationToken: "t", signedUrl: undefined });
    vi.stubGlobal("fetch", reply(200, { maxSeconds: 180 })); await expect(startVoiceSession()).rejects.toBeInstanceOf(ApiError);
  });
});
