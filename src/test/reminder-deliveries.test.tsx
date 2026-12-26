import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { deliveryText, ReminderDeliveries } from "@/components/app/ReminderDeliveries";
import type { ReminderDelivery } from "@/lib/api";
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), getReminderDeliveries: api.get }));
afterEach(cleanup);
const d = (x: Partial<ReminderDelivery> = {}): ReminderDelivery => ({ jobId: "a", text: "לקחת תרופה", dueAt: "2026-12-26T16:00:00.000Z", state: "waiting", reason: "", acceptedAt: null, devicesAccepted: 0, devices: 2, retrying: true, ...x });
it("each state has its own wording, and none of them claims arrival on the device", () => {
  expect(deliveryText(d())).toBe("ממתינה למסירה. השרת ממשיך לנסות.");
  expect(deliveryText(d({ reason: "no_device" }))).toContain("אין מכשיר רשום");
  expect(deliveryText(d({ state: "accepted", devicesAccepted: 1 }))).toBe("נמסרה לשירות ה־Push (1 מתוך 2 מכשירים). אין אישור שהופיעה במכשיר.");
  expect(deliveryText(d({ state: "failed", reason: "too_late" }))).toBe("לא נמסרה: עבר יותר מדי זמן מהמועד.");
  expect(deliveryText(d({ state: "failed", reason: "push_http_403" }))).not.toMatch(/403|http/);
});
it("shows Israel time; an older server shows nothing; an error is said", async () => {
  api.get.mockResolvedValueOnce([d({ state: "accepted", devicesAccepted: 2 })]); render(<ReminderDeliveries />);
  await waitFor(() => expect(screen.getByText(/18:00/)).toBeInTheDocument()); cleanup();
  api.get.mockResolvedValueOnce(null); const { container } = render(<ReminderDeliveries />); await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2)); expect(container).toBeEmptyDOMElement(); cleanup();
  api.get.mockRejectedValueOnce(new Error("x")); render(<ReminderDeliveries />); await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
});
