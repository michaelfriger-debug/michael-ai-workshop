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

import { sourcePodcastPrompt } from "@/lib/podcast";
describe("sourcePodcastPrompt", () => {
  it("embeds the pasted article and host line format", () => {
    const p = sourcePodcastPrompt("  כתבה על בינה מלאכותית  ", ["דניאל", "נועה"], "רציני", "short");
    expect(p).toContain("כתבה על בינה מלאכותית");
    expect(p).toContain("דניאל: ...");
    expect(p).toContain("16 תורות");
  });
});

import { podcastPrompt as pp2, sourcePodcastPrompt as sp2 } from "@/lib/podcast";
describe("host dynamics", () => {
  it("debate adds skeptic instructions", () => { expect(pp2("x", ["א", "ב"], "t", "short", "debate")).toContain("ויכוח סוער"); });
  it("teacher applies to source mode", () => { expect(sp2("x", ["א", "ב"], "t", "short", "teacher")).toContain("מורה ותלמיד"); });
  it("interview adds interviewer", () => { expect(pp2("x", ["א", "ב"], "t", "short", "interview")).toContain("ראיון עיתונאי"); });
  it("classic adds nothing", () => { expect(pp2("x", ["א", "ב"], "t", "short")).not.toContain("דינמיקה"); });
});
