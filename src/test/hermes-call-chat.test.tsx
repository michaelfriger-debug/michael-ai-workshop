import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatView } from "@/components/app/ChatView";
import { streamChat, telDialConfirm, telDialParse, telDialRequest } from "@/lib/api";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn(), Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/app/PageHeader", () => ({ PageHeader: () => null }));
vi.mock("@/components/app/ChatActions", () => ({ ChatActions: () => null }));
vi.mock("@/components/app/BrowserTakeover", () => ({ useBrowserTakeover: () => ({ open: vi.fn() }) }));
vi.mock("@/lib/useApi", () => ({ useApi: () => [] }));
vi.mock("@/lib/chatStore", async (original) => ({ ...await original<typeof import("@/lib/chatStore")>(), useLocalChats: () => [] }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), isMockMode: () => false, streamChat: vi.fn(), telDialParse: vi.fn(), telDialRequest: vi.fn(), telDialConfirm: vi.fn(async () => ({ ok: true, call_id: "conv_1" })), getTelOutbound: vi.fn(async () => ({ enabled: true, retentionDays: 30, calls: [] })) }));

const none: never[] = [], ASK = "מאיה, תתקשרי למוסך ותשאלי אם הרכב מוכן";
const box = () => screen.getByRole("textbox", { name: "הודעה" });
const say = (text: string) => { fireEvent.change(box(), { target: { value: text } }); fireEvent.keyDown(box(), { key: "Enter" }); if (!screen.queryByText(text)) fireEvent.click(screen.getByRole("button", { name: /^שלח/ })); };
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); Element.prototype.scrollIntoView = vi.fn(); vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
  vi.mocked(streamChat).mockResolvedValue("תשובת הרמס");
  vi.mocked(telDialParse).mockResolvedValue({ status: "ok", to: "+972501112222", name: "מוסך", known: true, purpose: "לשאול אם הרכב מוכן", later: false });
  vi.mocked(telDialRequest).mockResolvedValue({ approval_id: "AP1", to: "+972501112222", name: "מוסך", purpose: "לשאול אם הרכב מוכן", expires_in: 120 });
  render(<ChatView title="Hermes" initialModel="hermes-agent" initialMessages={none} />);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("messages never dial, not even an approval in words; only the button does, once", async () => {
  say(ASK); fireEvent.click(await screen.findByRole("button", { name: "המשך לאישור" })); await screen.findByRole("alertdialog", { name: "אישור חיוג" });
  expect(streamChat).not.toHaveBeenCalled(); say("אשר וחייג עכשיו"); await waitFor(() => expect(streamChat).toHaveBeenCalled()); expect(telDialConfirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "אשר וחייג" })); await screen.findByText(/מאיה מתקשרת אל מוסך/); expect(telDialConfirm).toHaveBeenCalledOnce();
});
it("the way out: the original message goes to Hermes once and nothing is requested", async () => {
  say(ASK); await screen.findByRole("button", { name: "המשך לאישור" }); await act(async () => { fireEvent.click(screen.getByRole("button", { name: "שלח ל־Hermes במקום" })); });
  await screen.findByText("תשובת הרמס"); expect(streamChat).toHaveBeenCalledOnce(); expect(telDialRequest).not.toHaveBeenCalled(); expect(screen.queryByRole("region", { name: "בקשת שיחה" })).toBeNull();
});
it("not a request after all: it reaches Hermes by itself; a reminder to call stays a reminder", async () => {
  vi.mocked(telDialParse).mockResolvedValue({ status: "unrecognized" }); say("מתי תתקשר לדני?"); await screen.findByText("תשובת הרמס"); expect(streamChat).toHaveBeenCalledOnce();
  vi.mocked(telDialParse).mockClear(); say("תזכיר לי מחר ב-9 להתקשר לדני"); await screen.findByRole("region", { name: "אישור תזכורת" }); expect(telDialParse).not.toHaveBeenCalled();
});
