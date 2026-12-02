import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync("public/sw.js", "utf8");
function worker(status = 200, networkError = false, existing = false) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn(async (_title: string, _options: unknown) => {});
  const openWindow = vi.fn(async (_url: string) => {});
  const focus = vi.fn(async () => client);
  const navigate = vi.fn(async () => client);
  const client = { url: "https://app.test/", focus, navigate };
  const fetch = vi.fn(async () => {
    if (networkError) throw new Error("offline");
    return { status };
  });
  runInNewContext(source, {
    URL, fetch,
    self: {
      location: { origin: "https://app.test" },
      addEventListener: (type: string, handler: (event: unknown) => void) => { handlers[type] = handler; },
      registration: { showNotification },
      clients: { matchAll: async () => existing ? [client] : [], openWindow },
    },
  });
  async function dispatch(type: string, data: object) {
    let pending = Promise.resolve();
    const handler = handlers[type];
    if (!handler) throw new Error(`Missing handler ${type}`);
    handler({ ...data, waitUntil: (p: Promise<void>) => { pending = p; } });
    await pending;
  }
  const push = (payload: object) => dispatch("push", { data: { json: () => payload } });
  const close = vi.fn();
  const click = (data: object, action = "") => dispatch("notificationclick", { action, notification: { data, close } });
  return { push, click, close, showNotification, openWindow, fetch, navigate, focus };
}

describe("task messaging worker", () => {
  it("offers done and snooze for exactly one task", async () => {
    const w = worker();
    await w.push({ taskIds: ["t3"], body: "test", tag: "tasks-t3" });
    expect(w.showNotification).toHaveBeenCalledWith("Michael AI", expect.objectContaining({
      tag: "tasks-t3", renotify: true, data: { taskIds: ["t3"], body: "test" },
      actions: [{ action: "done", title: "✅ בוצע" }, { action: "snooze", title: "⏰ דחה" }],
    }));
  });
  it("offers only snooze for several tasks and never completes them together", async () => {
    const w = worker();
    await w.push({ taskIds: ["t3", "t4"], tag: "tasks-group" });
    expect(w.showNotification.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ actions: [{ action: "snooze", title: "📋 פתח את המשימות" }] }));
    await w.click({ taskIds: ["t3", "t4"] }, "done");
    expect(w.fetch).not.toHaveBeenCalled();
    expect(w.openWindow).toHaveBeenCalledWith("https://app.test/tasks/snooze?ids=t3%2Ct4");
  });
  it("posts one authenticated done action and acknowledges HTTP 200", async () => {
    const w = worker();
    await w.click({ taskIds: ["t3"] }, "done");
    expect(w.fetch).toHaveBeenCalledExactlyOnceWith("/api/tasks/action", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: '{"id":"t3","action":"done"}',
    });
    expect(w.close).toHaveBeenCalledOnce();
    expect(w.showNotification).toHaveBeenCalledWith("✅ סומן כבוצע", expect.objectContaining({ tag: "tasks-ack" }));
    expect(w.openWindow).not.toHaveBeenCalled();
  });
  it.each([201, 204, 400, 401, 500])("falls back without retrying on HTTP %s", async (status) => {
    const w = worker(status);
    await w.click({ taskIds: ["t3"] }, "done");
    expect(w.fetch).toHaveBeenCalledOnce();
    expect(w.openWindow).toHaveBeenCalledWith("https://app.test/tasks/snooze?ids=t3");
    expect(w.showNotification).not.toHaveBeenCalled();
  });
  it("falls back without retrying on a network error", async () => {
    const w = worker(200, true);
    await w.click({ taskIds: ["t3"] }, "done");
    expect(w.fetch).toHaveBeenCalledOnce();
    expect(w.openWindow).toHaveBeenCalledWith("https://app.test/tasks/snooze?ids=t3");
  });
  it("navigates and focuses an existing window for snooze", async () => {
    const w = worker(200, false, true);
    await w.click({ taskIds: ["t3", "t4"] }, "snooze");
    expect(w.navigate).toHaveBeenCalledWith("https://app.test/tasks/snooze?ids=t3%2Ct4");
    expect(w.focus).toHaveBeenCalledOnce();
    expect(w.openWindow).not.toHaveBeenCalled();
    expect(w.fetch).not.toHaveBeenCalled();
  });
  it("tapping a group notification opens the list of exactly its tasks", async () => {
    const w = worker();
    await w.click({ taskIds: ["t5", "t6", "t7"], body: "⏰ a · b · c" });
    expect(w.close).toHaveBeenCalledOnce();
    expect(w.openWindow).toHaveBeenCalledWith("https://app.test/tasks/snooze?ids=t5%2Ct6%2Ct7");
    expect(w.fetch).not.toHaveBeenCalled();
  });
  it("opens the body as a Hermes draft without sending", async () => {
    const w = worker();
    await w.click({ taskIds: ["t3"], body: "⏰ לטעון מברשת" });
    const url = new URL(String(w.openWindow.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/agent/hermes");
    expect(url.searchParams.get("taskDraft")).toBe("לגבי המשימה: לטעון מברשת — ");
    expect(w.fetch).not.toHaveBeenCalled();
  });
  it.each([undefined, []])("preserves notifications without task ids", async (taskIds) => {
    const w = worker();
    await w.push({ title: "Other", body: "unchanged", url: "/notifications", tag: "other", taskIds });
    expect(w.showNotification).toHaveBeenCalledWith("Other", {
      body: "unchanged", icon: "/icon-192.png", badge: "/icon-192.png", dir: "rtl", lang: "he", tag: "other", data: { url: "/notifications" },
    });
    await w.click({ url: "/notifications" });
    expect(w.openWindow).toHaveBeenCalledWith("/notifications");
    expect(w.fetch).not.toHaveBeenCalled();
  });
});