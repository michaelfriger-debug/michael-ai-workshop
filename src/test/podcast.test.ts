import { describe, expect, it } from "vitest";
import { parseScript } from "@/lib/podcast";

describe("parseScript", () => {
  it("assigns lines to the two hosts and joins continuations", () => {
    const r = parseScript("דניאל: שלום\nנועה: היי\nהמשך\nכותרת בלי מנחה", ["דניאל", "נועה"]);
    expect(r).toEqual([{ host: 0, text: "שלום" }, { host: 1, text: "היי המשך כותרת בלי מנחה" }]);
  });
  it("ignores lines of unknown speakers", () => {
    expect(parseScript("קריין: מוזיקה\n**דניאל**: טוב", ["דניאל", "נועה"])).toEqual([{ host: 0, text: "טוב" }]);
  });
});
