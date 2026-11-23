import { describe, expect, it } from "vitest";
import { parseListCommand } from "@/lib/hermesLists";
describe("parseListCommand", () => {
  it("new topic list", () => expect(parseListCommand("תרשום ברשימת ציוד לקמפינג: אוהל, גזייה, פנס")).toEqual({ kind: "add", list: "ציוד לקמפינג", items: ["אוהל", "גזייה", "פנס"] }));
  it("item before list", () => expect(parseListCommand("תוסיף חלב לרשימת קניות")).toEqual({ kind: "add", list: "קניות", items: ["חלב"] }));
  it("task", () => expect(parseListCommand("משימה: להתקשר למוסך")).toEqual({ kind: "add", list: "משימות", items: ["להתקשר למוסך"] }));
  it("delete", () => expect(parseListCommand("תמחק את רשימת ציוד לקמפינג")).toEqual({ kind: "delete", list: "ציוד לקמפינג" }));
  it("normal chat", () => expect(parseListCommand("מה מזג האוויר?")).toEqual({ kind: "none" }));
});
