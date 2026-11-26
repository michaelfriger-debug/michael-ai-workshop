import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useWakeLock } from "@/hooks/use-wake-lock";

describe("useWakeLock", () => {
  it("requests on activate, re-requests on visible, releases on deactivate", async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    const { rerender } = renderHook(({ a }) => useWakeLock(a), { initialProps: { a: true } });
    await Promise.resolve(); await Promise.resolve();
    expect(request).toHaveBeenCalledWith("screen");
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(2);
    rerender({ a: false });
    expect(release).toHaveBeenCalled();
  });
  it("fails silently when request rejects", async () => {
    Object.defineProperty(navigator, "wakeLock", { value: { request: () => Promise.reject(new Error("no")) }, configurable: true });
    expect(() => renderHook(() => useWakeLock(true))).not.toThrow();
  });
});
