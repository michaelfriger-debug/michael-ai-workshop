import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserTakeoverProvider, useBrowserTakeover } from "@/components/app/BrowserTakeover";
import { fullUrl, LIVE_PATHS, liveAgentForModel } from "@/lib/liveBrowser";

const mode = vi.hoisted(() => ({ mock: false }));
vi.mock("@/lib/api", () => ({ isMockMode: () => mode.mock }));
afterEach(() => { cleanup(); mode.mock = false; });

function Triggers({ onContinue }: { onContinue: () => void }) {
  const takeover = useBrowserTakeover();
  return <><button onClick={() => takeover.open("hermes", onContinue)}>Hermes</button><button onClick={() => takeover.open("openclaw", onContinue)}>OpenClaw</button></>;
}

describe("browser takeover", () => {
  it.each(["hermes", "openclaw"] as const)("opens only %s's VPS screen and returns without collecting credentials", (agent) => {
    const onContinue = vi.fn();
    render(<BrowserTakeoverProvider><Triggers onContinue={onContinue} /></BrowserTakeoverProvider>);
    fireEvent.click(screen.getByRole("button", { name: agent === "hermes" ? "Hermes" : "OpenClaw" }));
    const frame = document.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe(fullUrl(LIVE_PATHS[agent]));
    expect(new URL(frame?.getAttribute("src") ?? "", "https://example.com").searchParams.has("view_only")).toBe(false);
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "סיימתי, חזרה לצ׳אט" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("closing does not signal completion", () => {
    const onContinue = vi.fn();
    render(<BrowserTakeoverProvider><Triggers onContinue={onContinue} /></BrowserTakeoverProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Hermes" }));
    fireEvent.click(screen.getByRole("button", { name: "סגור חלונית השתלטות" }));
    expect(onContinue).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("maps only browser-capable models to their own agent", () => {
    expect(liveAgentForModel("hermes-agent")).toBe("hermes");
    expect(liveAgentForModel("openclaw:openrouter/openai/gpt-5")).toBe("openclaw");
    expect(liveAgentForModel("openai/gpt-5")).toBeNull();
  });

  it("never loads a VPS iframe in mock mode", () => {
    mode.mock = true;
    render(<BrowserTakeoverProvider><Triggers onContinue={vi.fn()} /></BrowserTakeoverProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Hermes" }));
    expect(document.querySelector("iframe")).toBeNull();
  });
});