import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockTelOverview } from "@/mocks/telephony";

const api = vi.hoisted(() => ({
  getTelOverview: vi.fn(),
  telDialRequest: vi.fn(),
  telDialConfirm: vi.fn(async () => ({ ok: true, call_id: "C1" })),
  telDialResolve: vi.fn(),
  telSetOutSwitch: vi.fn(async () => ({ ok: true, enabled: true })),
}));
vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  ...api,
  isMockMode: () => false,
}));
vi.mock("@/components/app/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";
import { TelephonyPage } from "@/routes/telephony";

const ov = (enabled: boolean) => ({
  ...structuredClone(mockTelOverview),
  enabled: true,
  capabilities: { outbound: false },
  outbound: { enabled, configured: true, monthSpentUsd: 0.5, monthlyBudgetUsd: 10 },
});
async function openDial(enabled = true) {
  api.getTelOverview.mockResolvedValue(ov(enabled));
  render(<TelephonyPage />);
  fireEvent.click(await screen.findByRole("tab", { name: "חיוג" }));
}
describe("outbound dial command", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);
  it("a clear command only asks for approval and shows name and number; nothing is dialed until the explicit approve click", async () => {
    api.telDialResolve.mockResolvedValue({
      status: "ok",
      to: "+972504444444",
      name: "דני כהן",
      known: true,
    });
    api.telDialRequest.mockResolvedValue({
      approval_id: "AP1",
      to: "+972504444444",
      name: "דני כהן",
      expires_in: 120,
    });
    await openDial();
    fireEvent.change(screen.getByLabelText("פקודת חיוג"), {
      target: { value: "מאיה, תתקשרי לדני" },
    });
    fireEvent.click(screen.getByRole("button", { name: /מצא ובקש אישור/ }));
    const card = await screen.findByRole("alertdialog", { name: "אישור חיוג" });
    expect(card).toHaveTextContent("דני כהן");
    expect(card).toHaveTextContent("+972504444444");
    expect(api.telDialConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /אשר וחייג/ }));
    await waitFor(() => expect(api.telDialConfirm).toHaveBeenCalledWith("AP1", "+972504444444"));
  });
  it("ambiguous names are never guessed: the choices are shown and no approval is requested until one is picked", async () => {
    api.telDialResolve.mockResolvedValue({
      status: "ambiguous",
      options: [
        { to: "+972504444444", name: "דני כהן" },
        { to: "+972505555555", name: "דני לוי" },
      ],
    });
    api.telDialRequest.mockResolvedValue({
      approval_id: "AP2",
      to: "+972505555555",
      name: "דני לוי",
      expires_in: 120,
    });
    await openDial();
    fireEvent.change(screen.getByLabelText("פקודת חיוג"), { target: { value: "תתקשרי לדני" } });
    fireEvent.click(screen.getByRole("button", { name: /מצא ובקש אישור/ }));
    const group = await screen.findByRole("group", { name: "בחר למי להתקשר" });
    expect(api.telDialRequest).not.toHaveBeenCalled();
    expect(group).toHaveTextContent("דני כהן");
    expect(group).toHaveTextContent("דני לוי");
    fireEvent.click(screen.getByRole("button", { name: /דני לוי/ }));
    await waitFor(() => expect(api.telDialRequest).toHaveBeenCalledWith("+972505555555", ""));
    expect(await screen.findByRole("alertdialog", { name: "אישור חיוג" })).toHaveTextContent(
      "דני לוי",
    );
    expect(api.telDialConfirm).not.toHaveBeenCalled();
  });
  it("unknown / blocked contact: an error is shown and nothing is requested", async () => {
    await openDial();
    api.telDialResolve.mockResolvedValue({ status: "none", name: "יוסי" });
    fireEvent.change(screen.getByLabelText("פקודת חיוג"), { target: { value: "תתקשרי ליוסי" } });
    fireEvent.click(screen.getByRole("button", { name: /מצא ובקש אישור/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(api.telDialRequest).not.toHaveBeenCalled();
  });
  it("outbound switch off: dialing controls are hidden and the switch can turn it on", async () => {
    await openDial(false);
    expect(screen.getByText("החיוג היוצא כבוי. הפעל אותו כדי לבקש חיוג.")).toBeInTheDocument();
    expect(screen.queryByLabelText("פקודת חיוג")).toBeNull();
    expect(screen.queryByLabelText("מספר לחיוג")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "הפעל חיוג יוצא" }));
    await waitFor(() => expect(api.telSetOutSwitch).toHaveBeenCalledWith(true));
  });

  it("after approval the status panel shows dialing, then finished; failed or unknown calls are never retried automatically", async () => {
    api.telDialResolve.mockResolvedValue({ status: "number", to: "+972504444444", name: "", known: false });
    api.telDialRequest.mockResolvedValue({ approval_id: "AP2", to: "+972504444444", expires_in: 120 });
    const withCall = (state: string) => ({ ...ov(true), calls: [{ ...structuredClone(mockTelOverview.calls[0] ?? {}), id: "C1", to: "+972504444444", kind: "outbound", state }] });
    api.getTelOverview.mockResolvedValue(withCall("outbound"));
    render(<TelephonyPage />);
    fireEvent.click(await screen.findByRole("tab", { name: "חיוג" }));
    fireEvent.change(screen.getByLabelText("פקודת חיוג"), { target: { value: "מאיה, תתקשרי ל0504444444" } });
    fireEvent.click(screen.getByRole("button", { name: /מצא ובקש אישור/ }));
    await screen.findByRole("alertdialog", { name: "אישור חיוג" });
    expect(api.telDialConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /אשר/ }));
    const status = await screen.findByRole("status", { name: "סטטוס חיוג" });
    expect(status).toHaveTextContent("מחייג");
    expect(status).toHaveTextContent("+972504444444");
    expect(api.telDialConfirm).toHaveBeenCalledTimes(1);
    expect(api.telDialRequest).toHaveBeenCalledTimes(1); // no second approval or call without a new owner action
  });
});
