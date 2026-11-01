import { beforeEach, describe, expect, it } from "vitest";
import { CHATS_KEY, autoTitle, createLocalChat, saveLocalChat } from "@/lib/chatStore";
import { toLegacySchedule } from "@/lib/api";

describe("legacy chat history", () => {
  beforeEach(() => localStorage.clear());
  it("stores chats under michael-ai-chats-v2 as {id,title,messages,createdAt} (+updatedAt for device sync)", () => {
    const c = createLocalChat();
    saveLocalChat({ ...c, messages: [{ role: "user", content: "hi", createdAt: 1, model: "hermes-agent" }] });
    const stored = JSON.parse(localStorage.getItem(CHATS_KEY)!);
    expect(Object.keys(stored[0]).sort()).toEqual(["createdAt", "id", "messages", "title", "updatedAt"]);
    expect(typeof stored[0].updatedAt).toBe("number");
    expect(stored[0].messages[0]).toEqual({ role: "user", content: "hi", createdAt: 1, model: "hermes-agent" });
  });
  it("titles like legacy autoTitle (34 chars + ...)", () => {
    expect(autoTitle("שיחה חדשה", "a".repeat(40))).toBe("a".repeat(34) + "...");
    expect(autoTitle("קיים", "x")).toBe("קיים");
  });
});

describe("agent schedule save format", () => {
  it("maps Sun-Thu to legacy weekdays", () => {
    expect(toLegacySchedule({ enabled: true, time: "08:00", days: [0, 1, 2, 3, 4] })).toEqual({ enabled: true, frequency: "weekdays", days: [], time: "08:00", timezone: "Asia/Jerusalem" });
  });
  it("maps other days to custom day codes", () => {
    expect(toLegacySchedule({ enabled: false, time: "09:00", days: [1, 3] }).days).toEqual(["mon", "wed"]);
  });
});
