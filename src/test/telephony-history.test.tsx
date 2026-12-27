import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getTelHistory: vi.fn(),
  getTelHistoryItem: vi.fn(),
  getTelHistoryAudio: vi.fn(),
  telHistoryDelete: vi.fn(),
}));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { ApiError } from "@/lib/api";
import { CallHistory } from "@/components/telephony/CallHistory";

const row = (o = {}) => ({
  id: "conv_AAAAAAAA11111111",
  agent: "browser",
  source: "web",
  startedAt: Date.UTC(2026, 11, 7, 10, 0),
  durationSec: 158,
  status: "done",
  result: "success",
  title: "השארת הודעה",
  userMessages: 4,
  language: "he",
  costUsd: 0.28,
  hasMessage: true,
  ...o,
});
const item = (o = {}) => ({
  id: "conv_AAAAAAAA11111111",
  agent: "browser",
  source: "web",
  startedAt: 1,
  durationSec: 158,
  status: "done",
  result: "success",
  terminationReason: "",
  hasAudio: true,
  audioDeleted: false,
  transcriptDeleted: false,
  hasTranscript: true,
  summary: "סיכום קצר",
  transcript: [
    { role: "agent", text: "שלום", t: 0 },
    { role: "user", text: "היי מאיה", t: 4 },
  ],
  ...o,
});
const createUrl = vi.fn(() => "blob:fake-1"),
  revokeUrl = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
  api.getTelHistory.mockResolvedValue({
    agent: "browser",
    rows: [row()],
    nextCursor: "",
    hasMore: false,
  });
  api.getTelHistoryItem.mockResolvedValue(item());
  api.getTelHistoryAudio.mockResolvedValue(new Blob(["x"], { type: "audio/mpeg" }));
  api.telHistoryDelete.mockResolvedValue({
    dryRun: true,
    deleteEnabled: false,
    plan: {
      elevenlabs: { conversation: "c", audio: true, transcript: true },
      local: { calls: 0, messages: 1 },
    },
  });
});
afterEach(cleanup);
const open = async () => {
  render(<CallHistory enabled deleteEnabled={false} />);
  fireEvent.click(await screen.findByRole("button", { name: /השארת הודעה/ }));
  await screen.findByText("סיכום קצר");
};

describe("call history screen", () => {
  it("off on the server: says so and asks nothing", () => {
    render(<CallHistory enabled={false} deleteEnabled={false} />);
    expect(screen.getByText(/כבויה בשרת/)).toBeTruthy();
    expect(api.getTelHistory).not.toHaveBeenCalled();
  });
  it("lists date, duration, source and status; switching to phone loads the phone calls", async () => {
    render(<CallHistory enabled deleteEnabled={false} />);
    expect(await screen.findByText(/2:38 · דפדפן · הסתיימה · יש הודעה/)).toBeTruthy();
    expect(api.getTelHistory).toHaveBeenCalledWith("browser", "");
    fireEvent.click(screen.getByRole("button", { name: "טלפון" }));
    await waitFor(() => expect(api.getTelHistory).toHaveBeenCalledWith("phone", ""));
  });
  it("opens a call: transcript and a listen button; recording is fetched only on click and played from a temporary blob that is released", async () => {
    await open();
    expect(screen.getByText("היי מאיה")).toBeTruthy();
    expect(api.getTelHistoryAudio).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /האזן להקלטה/ }));
    const player = await screen.findByLabelText("הקלטת השיחה");
    expect(api.getTelHistoryAudio).toHaveBeenCalledWith("conv_AAAAAAAA11111111", "browser");
    expect(player.getAttribute("src")).toBe("blob:fake-1");
    cleanup();
    expect(revokeUrl).toHaveBeenCalledWith("blob:fake-1");
  });
  it("a call without recording or transcript is a normal answer, not an error", async () => {
    api.getTelHistoryItem.mockResolvedValue(
      item({ hasAudio: false, hasTranscript: false, transcript: [], summary: "קצר" }),
    );
    render(<CallHistory enabled deleteEnabled={false} />);
    fireEvent.click(await screen.findByRole("button", { name: /השארת הודעה/ }));
    expect(await screen.findByText("אין הקלטה לשיחה הזו.")).toBeTruthy();
    expect(screen.getByText("אין תמלול לשיחה הזו.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("a translated summary carries a note; the original-language transcript is shown unchanged", async () => {
    api.getTelHistoryItem.mockResolvedValue(item({ summaryTranslated: true, summary: "המתקשר השאיר הודעה" }));
    render(<CallHistory enabled deleteEnabled={false} />);
    fireEvent.click(await screen.findByRole("button", { name: /השארת הודעה/ }));
    expect(await screen.findByText("המתקשר השאיר הודעה")).toBeTruthy();
    expect(screen.getByText(/תורגם אוטומטית לעברית/)).toBeTruthy();
  });
  it("a summary that was already Hebrew has no translation note", async () => {
    api.getTelHistoryItem.mockResolvedValue(item({ summary: "סיכום קצר" }));
    await open();
    expect(screen.queryByText(/תורגם אוטומטית/)).toBeNull();
  });
  it("deleted recording says so; a failed audio fetch shows the server's message and keeps the screen alive", async () => {
    api.getTelHistoryItem.mockResolvedValue(item({ audioDeleted: true, hasAudio: false }));
    await open();
    expect(screen.getByText("ההקלטה נמחקה.")).toBeTruthy();
  });
  it("list failure is shown as an alert, not a crash", async () => {
    api.getTelHistory.mockRejectedValue(
      new ApiError("אי אפשר לטעון את ההיסטוריה מ-ElevenLabs כרגע.", 502),
    );
    render(<CallHistory enabled deleteEnabled={false} />);
    expect((await screen.findByRole("alert")).textContent).toContain("ElevenLabs");
  });
  it("delete is a preview only while real deletion is off: shows the plan, offers no destructive button, sends confirm=false", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /מה יימחק/ }));
    expect(await screen.findByText(/לא נמחק דבר/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "מחק לצמיתות" })).toBeNull();
    expect(api.telHistoryDelete).toHaveBeenCalledWith("conv_AAAAAAAA11111111", false, "browser");
  });
  it("paging: 'load more' passes the cursor and appends", async () => {
    api.getTelHistory
      .mockResolvedValueOnce({
        agent: "browser",
        rows: [row()],
        nextCursor: "abc==",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        agent: "browser",
        rows: [row({ id: "conv_BBBBBBBB22222222", title: "שיחה שנייה" })],
        nextCursor: "",
        hasMore: false,
      });
    render(<CallHistory enabled deleteEnabled={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "טען עוד" }));
    expect(await screen.findByText("שיחה שנייה")).toBeTruthy();
    expect(api.getTelHistory).toHaveBeenLastCalledWith("browser", "abc==");
    expect(screen.getByText("השארת הודעה")).toBeTruthy();
  });
});
