import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatView } from "@/components/app/ChatView";
import { streamChat } from "@/lib/api";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/components/app/ChatActions", () => ({ ChatActions: () => null }));
vi.mock("@/components/app/BrowserTakeover", () => ({ useBrowserTakeover: () => ({ open: vi.fn() }) }));
vi.mock("@/lib/useApi", () => ({ useApi: () => [] }));
vi.mock("@/lib/chatStore", async (original) => ({ ...await original<typeof import("@/lib/chatStore")>(), useLocalChats: () => [] }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), streamChat: vi.fn() }));

class Recognition {
  static latest: Recognition | undefined;
  static starts = 0;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: { results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  start() { Recognition.latest = this; Recognition.starts++; }
  stop() { this.onend?.(); }
  result(text: string) { this.onresult?.({ results: [{ isFinal: true, 0: { transcript: text } }] }); }
}
class Utterance {
  lang = "";
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}
let utterance: Utterance | undefined;
let reply: ((text: string) => void) | undefined;
const emptyMessages: never[] = [];
const start = () => render(<ChatView title="Hermes" initialModel="hermes-agent" initialMessages={emptyMessages} />);
const turnOff = () => fireEvent.click(screen.getByRole("button", { name: "כבה שיחה קולית" }));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  Recognition.starts = 0;
  Recognition.latest = undefined;
  utterance = undefined;
  reply = undefined;
  vi.stubGlobal("SpeechRecognition", Recognition);
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), getVoices: () => [], speak: (u: Utterance) => { utterance = u; } });
  vi.mocked(streamChat).mockImplementation(() => new Promise<string>((resolve) => { reply = resolve; }));
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("inline continuous voice", () => {
  it("prefills a task notification draft without sending or starting voice playback", async () => {
    const draft = "לגבי המשימה: לטעון מברשת — ";
    render(<ChatView title="Hermes" initialModel="hermes-agent" initialMessages={emptyMessages} notificationDraft={draft} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByRole("textbox", { name: "הודעה" })).toHaveValue(draft);
    expect(streamChat).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(Recognition.starts).toBe(0);
    expect(utterance).toBeUndefined();
  });
  it("sends speech, reads the answer and listens for the next turn without another click", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "שיחה קולית" }));
    expect(Recognition.latest?.lang).toBe("he-IL");
    act(() => Recognition.latest?.result("שלום הרמס"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(streamChat).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamChat).mock.calls[0]?.[0].messages.at(-1)?.content).toBe("שלום הרמס");
    await act(async () => reply?.("שלום מיכאל"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(utterance?.text).toBe("שלום מיכאל");
    await act(async () => { utterance?.onend?.(); await Promise.resolve(); });
    expect(Recognition.starts).toBe(2);
    act(() => Recognition.latest?.result("מה שלומך"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(vi.mocked(streamChat).mock.calls[1]?.[0].messages.at(-1)?.content).toBe("מה שלומך");
  });

  it("does not send a pending transcript after the user turns the call off", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "שיחה קולית" }));
    act(() => Recognition.latest?.result("אל תשלח"));
    turnOff();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(streamChat).not.toHaveBeenCalled();
    expect(Recognition.starts).toBe(1);
  });

  it("does not restart the microphone from an old speech callback after disabling", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "שיחה קולית" }));
    act(() => Recognition.latest?.result("שלום"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await act(async () => reply?.("שלום לך"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const stale = utterance;
    turnOff();
    act(() => stale?.onend?.());
    expect(Recognition.starts).toBe(1);
    expect(window.speechSynthesis.cancel).toHaveBeenCalled();
  });

  it("plays the reply from the server voice and listens again when it ends", async () => {
    const audios: { onended: (() => void) | null; play: () => Promise<void>; pause: () => void; src: string }[] = [];
    vi.stubGlobal("Audio", class { src = ""; onended: (() => void) | null = null; onerror = null; constructor() { audios.push(this); } play() { return Promise.resolve(); } pause() {} });
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const fetchMock = vi.fn(() => Promise.resolve(new Response(new Blob(["mp3"]), { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    start();
    fireEvent.click(screen.getByRole("button", { name: "שיחה קולית" }));
    act(() => Recognition.latest?.result("שלום"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await act(async () => reply?.("שלום מיכאל"));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fetchMock).toHaveBeenCalledWith("/api/tts", expect.objectContaining({ method: "POST", body: JSON.stringify({ text: "שלום מיכאל" }) }));
    expect(utterance).toBeUndefined();
    expect(Recognition.starts).toBe(1);
    await act(async () => { audios[0]?.onended?.(); await vi.advanceTimersByTimeAsync(0); });
    expect(Recognition.starts).toBe(2);
  });
});
