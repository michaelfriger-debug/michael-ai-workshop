import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ getTelPending: vi.fn(), telVerifyDecide: vi.fn(), telApprovalDecide: vi.fn(), telVerifyTest: vi.fn() }));
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), ...api, isMockMode: () => false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
import { ApiError } from "@/lib/api";
import { ApprovalInbox, leftNow } from "@/components/telephony/ApprovalInbox";

const pending = (over: Record<string, unknown> = {}) => ({
  now: 0,
  verifications: [{ id: "v1-aaaaaaaa", callId: "CA1", from: "+972501234567", name: "", secondsLeft: 90 }],
  approvals: [{ id: "a1-aaaaaaaa", callId: "CA1", action: "send_external_message", label: "שליחת הודעה", params: { to: "דנה", text: "אאחר" }, summary: "לשלוח הודעה", from: "+972501234567", secondsLeft: 100, bind: "abcdef0123456789" }],
  ...over,
});
beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); });
afterEach(cleanup);

describe("leftNow", () => {
  it("counts down from the server value and never goes below zero", () => {
    expect(leftNow(90, 1000, 1000)).toBe(90); expect(leftNow(90, 1000, 31_000)).toBe(60); expect(leftNow(5, 0, 60_000)).toBe(0);
  });
});
describe("ApprovalInbox", () => {
  it("shows the exact action and parameters, and approves one item by id", async () => {
    api.getTelPending.mockResolvedValue(pending()); api.telApprovalDecide.mockResolvedValue({ ok: true, state: "approved" });
    render(<ApprovalInbox />);
    await screen.findByText(/מאיה מבקשת אישור: שליחת הודעה/);
    expect(screen.getByText("אאחר")).toBeTruthy(); expect(screen.getByText("abcdef0123456789")).toBeTruthy();
    fireEvent.click(screen.getByText("אשר פעולה זו בלבד"));
    await waitFor(() => expect(api.telApprovalDecide).toHaveBeenCalledWith("a1-aaaaaaaa", "approve"));
    expect(api.telVerifyDecide).not.toHaveBeenCalled();
    await screen.findByText(/ביצוע בפועל: עדיין לא זמין/);
  });
  it("verification: decline is sent as decline, and an error from the server is shown, not hidden", async () => {
    api.getTelPending.mockResolvedValue(pending({ approvals: [] })); api.telVerifyDecide.mockRejectedValue(new ApiError("השיחה הסתיימה, אי אפשר לאשר.", 409));
    render(<ApprovalInbox />);
    fireEvent.click(await screen.findByText("זה לא אני, דחה"));
    await waitFor(() => expect(api.telVerifyDecide).toHaveBeenCalledWith("v1-aaaaaaaa", "decline"));
    await screen.findByText("השיחה הסתיימה, אי אפשר לאשר.");
  });
  it("an expired request cannot be approved", async () => {
    api.getTelPending.mockResolvedValue(pending({ verifications: [], approvals: [{ ...pending().approvals[0], secondsLeft: 0 }] }));
    render(<ApprovalInbox />);
    const btn = (await screen.findByText("אשר פעולה זו בלבד")) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
  it("hides completely when the server feature is off (503) and shows the empty state when nothing is pending", async () => {
    api.getTelPending.mockRejectedValue(new ApiError("x", 503));
    const a = render(<ApprovalInbox />); await waitFor(() => expect(api.getTelPending).toHaveBeenCalled());
    await waitFor(() => expect(a.container.textContent).toBe("")); a.unmount();
    api.getTelPending.mockReset(); api.getTelPending.mockResolvedValue(pending({ verifications: [], approvals: [] }));
    render(<ApprovalInbox />); await screen.findByText("אין בקשות ממתינות.");
  });
  it("the test-push button calls the free check only", async () => {
    api.getTelPending.mockResolvedValue(pending({ verifications: [], approvals: [] })); api.telVerifyTest.mockResolvedValue({ ok: true, request_id: "test-1", notified: true });
    render(<ApprovalInbox />); fireEvent.click(await screen.findByLabelText("בדוק התראות"));
    await waitFor(() => expect(api.telVerifyTest).toHaveBeenCalledTimes(1));
    expect(api.telApprovalDecide).not.toHaveBeenCalled(); expect(api.telVerifyDecide).not.toHaveBeenCalled();
  });
});
