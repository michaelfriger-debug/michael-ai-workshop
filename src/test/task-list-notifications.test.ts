import { describe, expect, it } from "vitest";
import { handledNotifications } from "@/routes/tasks.snooze";

const n = (taskIds?: unknown) => ({ data: taskIds === undefined ? { url: "/" } : { taskIds } });

describe("closing task notifications after the list is handled", () => {
  it("closes a group notification only when all of its tasks were handled", () => {
    const group = n(["t5", "t6", "t7"]);
    expect(handledNotifications([group], new Set(["t5", "t6"]))).toEqual([]);
    expect(handledNotifications([group], new Set(["t5", "t6", "t7"]))).toEqual([group]);
  });
  it("closes a single-task notification once that task is handled", () => {
    const single = n(["t3"]);
    expect(handledNotifications([single], new Set(["t3"]))).toEqual([single]);
  });
  it("never closes notifications that are not task notifications", () => {
    expect(handledNotifications([n(), n([]), { data: undefined }], new Set(["t1"]))).toEqual([]);
  });
});
