import { afterEach, describe, expect, it, vi } from "vitest";
import { isMockMode } from "@/lib/api";

function setHost(hostname: string) {
  vi.stubGlobal("location", { ...window.location, hostname });
  Object.defineProperty(window, "location", { value: { hostname }, configurable: true });
}

describe("mock mode", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("is ON when hostname contains 'lovable'", () => {
    setHost("id-preview--x.lovable.app");
    expect(isMockMode()).toBe(true);
  });

  it("is OFF on the real domain without VITE_USE_MOCKS", () => {
    vi.stubEnv("VITE_USE_MOCKS", "");
    setHost("michael.example.com");
    expect(isMockMode()).toBe(false);
  });

  it("is ON when VITE_USE_MOCKS=true on the real domain", () => {
    vi.stubEnv("VITE_USE_MOCKS", "true");
    setHost("michael.example.com");
    expect(isMockMode()).toBe(true);
  });
});
