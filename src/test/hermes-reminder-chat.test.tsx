import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatView } from "@/components/app/ChatView";
import { createManagerJob, getManagerJobs, streamChat, type ManagerJob } from "@/lib/api";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn(), Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/components/app/ChatActions", () => ({ ChatActions: () => null }));
vi.mock("@/components/app/BrowserTakeover", () => ({ useBrowserTakeover: () => ({ open: vi.fn() }) }));
vi.mock("@/lib/useApi", () => ({ useApi: () => [] }));
vi.mock("@/lib/chatStore", async (original) => ({ ...await original<typeof import("@/lib/chatStore")>(), useLocalChats: () => [] }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), isMockMode: () => false, isPushEnabled: async () => true, streamChat: vi.fn(), createManagerJob: vi.fn(), getManagerJobs: vi.fn() }));

const none: never[] = [];
let jobs: ManagerJob[] = [];
const say = (text: string) => {
  render(<ChatView title="Hermes" initialModel="hermes-agent" initialMessages={none} />);
  fireEvent.change(screen.getByRole("textbox", { name: "הודעה" }), { target: { value: text } });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "הודעה" }), { key: "Enter" });
  if (!screen.queryByText(text)) fireEvent.click(screen.getByRole("button", { name: /^שלח/ }));
};
const lastSent = () => (vi.mocked(streamChat).mock.calls.at(-1)![0] as { messages: { role: string; content: string }[] }).messages;

beforeEach(() => {
  localStorage.clear(); jobs = [];
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  vi.mocked(streamChat).mockReset().mockResolvedValue("תשובת הרמס");
  vi.mocked(getManagerJobs).mockReset().mockImplementation(async () => ({ jobs: [...jobs] }));
  vi.mocked(createManagerJob).mockReset().mockImplementation(async (b) => { jobs.push({ id: "abc123", name: b.name, prompt: b.prompt, schedule: "once", enabled: true, state: "scheduled", nextRunAt: b.schedule, lastRunAt: null, lastStatus: null, lastError: null }); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("reminder messages in the Hermes chat", () => {
  it("a question that starts with תזכיר לי goes straight to Hermes", async () => {
    say("תזכיר לי מה סיכמנו אתמול");
    await waitFor(() => expect(screen.getByText("תשובת הרמס")).toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "אישור תזכורת" })).toBeNull();
  });
  it("a reminder opens the card, and after the server confirmed it the chat keeps one message", async () => {
    say("תזכיר לי מחר ב-9 לבדוק את השרת");
    expect(streamChat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "קבע תזכורת" }));
    await waitFor(() => expect(screen.getByText(/התזכורת נשמרה במתזמן/)).toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "אישור תזכורת" })).toBeNull();
    expect(createManagerJob).toHaveBeenCalledOnce();
  });
  it("from the card to Hermes: the original message once, no reminder created", async () => {
    say("תזכיר לי בראשון בבוקר לקנות חלב");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שלח ל־Hermes במקום" })); });
    await waitFor(() => expect(screen.getByText("תשובת הרמס")).toBeInTheDocument());
    expect(lastSent().filter((m) => m.role === "user").map((m) => m.content)).toEqual(["תזכיר לי בראשון בבוקר לקנות חלב"]);
    expect(createManagerJob).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "אישור תזכורת" })).toBeNull();
  });
});
