import { describe, expect, it } from "vitest";
import { fullUrl, thumbUrl } from "@/components/app/AppSidebar";

describe("cloud browser stream urls", () => {
  it("opens the sidebar thumbnail connected without a click", () => {
    const url = new URL(thumbUrl("live-browser"), "https://michael-ai-workshop.lovable.app");

    expect(url.pathname).toBe("/live-browser/vnc_lite.html");
    expect(url.searchParams.get("autoconnect")).toBe("true");
    expect(url.searchParams.get("reconnect")).toBe("true");
    expect(url.searchParams.get("path")).toBe("live-browser/websockify");
    expect(url.searchParams.get("view_only")).toBe("true");
  });

  it("keeps the full live view auto-connecting and scaled", () => {
    const url = new URL(fullUrl("live-browser-openclaw"), "https://michael-ai-workshop.lovable.app");

    expect(url.pathname).toBe("/live-browser-openclaw/vnc.html");
    expect(url.searchParams.get("autoconnect")).toBe("1");
    expect(url.searchParams.get("resize")).toBe("scale");
    expect(url.searchParams.get("path")).toBe("live-browser-openclaw/websockify");
  });

  it("points each agent at its own browser stream", () => {
    expect(thumbUrl("live-browser")).toContain("path=live-browser/websockify");
    expect(thumbUrl("live-browser-openclaw")).toContain("path=live-browser-openclaw/websockify");
    expect(thumbUrl("live-browser")).not.toContain("live-browser-openclaw");
  });
});
