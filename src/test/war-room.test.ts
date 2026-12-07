import { describe, expect, it } from "vitest";
import { SCHEDULE, systemPrompt, personaById, transcriptPrompt } from "@/lib/warRoom";

describe("war room", () => {
  it("three rounds: opening, crossfire, strategist verdict last", () => {
    expect(SCHEDULE.filter((s) => s.round === 1).map((s) => s.persona)).toEqual(["maverick", "skeptic", "strategist"]);
    expect(SCHEDULE.at(-1)).toEqual({ persona: "strategist", round: 3 });
  });
  it("verdict prompt asks for bottom line, matrix and 3 actions", () => {
    const s = systemPrompt(personaById("strategist"), "calm", 3);
    expect(s).toContain("השורה התחתונה"); expect(s).toContain("3 צעדים");
  });
  it("CEO intervention appears in the transcript", () => {
    expect(transcriptPrompt("ד", [{ persona: "ceo", round: 2, text: "תקציב 10,000" }])).toContain("המנכ״ל (התערבות): תקציב 10,000");
  });
});

import { speechForLine } from "@/lib/warRoom";
describe("verdict read aloud", () => {
  it("reads the verdict in full but skips the table; other replies keep the 600 limit", () => {
    const verdict = "## השורה התחתונה\nלבחור CapCut.\n\n## הזדמנויות מול סיכונים\n| הזדמנות | סיכון |\n|---|---|\n| מהיר | נעילה |\n\n## צעדים מיידיים\n1. פיילוט שבוע.";
    const s = speechForLine({ persona: "strategist", round: 3, text: verdict });
    expect(s.maxChars).toBe(1800);
    expect(s.text).not.toContain("|");
    expect(s.text).toContain("פיילוט שבוע");
    expect(speechForLine({ persona: "skeptic", round: 1, text: "x" }).maxChars).toBe(600);
  });
});

import { FOLLOW_UP_TASK, PERSONAS, ROUND_LABELS, followUpPrompt } from "@/lib/warRoom";
describe("distinct personas and follow-up questions", () => {
  it("each persona carries its own speaking style, and is told not to repeat itself", () => {
    const prompts = PERSONAS.map((p) => systemPrompt(p, "calm", 2));
    PERSONAS.forEach((p, i) => { expect(prompts[i]).toContain(p.style); PERSONAS.filter((o) => o.id !== p.id).forEach((o) => expect(prompts[i]).not.toContain(o.style)); });
    expect(new Set(PERSONAS.map((p) => p.style)).size).toBe(3);
    expect(prompts[0]).toContain("אל תחזור על טיעון שכבר אמרת");
  });
  it("a follow-up answer is in character, short, and answers the question instead of the round-2 task", () => {
    const s = followUpPrompt(personaById("skeptic"), "heated");
    expect(s).toContain(FOLLOW_UP_TASK);
    expect(s).toContain(personaById("skeptic").style);
    expect(s).toContain("2 עד 4 משפטים");
    expect(s).not.toContain("בחר טענה אחת ספציפית");
    expect(ROUND_LABELS[4]).toBe("שאלות המשך");
  });
});

import { firstSentence, positionsTable, verdictBottomLine } from "@/lib/warRoom";
describe("positions comparison without a model call", () => {
  const lines = [
    { persona: "maverick" as const, round: 1, text: "**לעבור עכשיו.** כי הזמן קריטי." },
    { persona: "skeptic" as const, round: 1, text: "אין לנו נתונים. צריך פיילוט." },
    { persona: "strategist" as const, round: 1, text: "יש כאן שני צדדים לגיטימיים." },
    { persona: "ceo" as const, round: 2, text: "תקציב 500 ש״ח" },
    { persona: "maverick" as const, round: 2, text: "בסדר, פיילוט של שבוע ואז מעבר מלא." },
    { persona: "skeptic" as const, round: 2, text: "אין לנו נתונים. צריך פיילוט." },
    { persona: "strategist" as const, round: 3, text: "## השורה התחתונה\nפיילוט שבוע עם CapCut ואז החלטה.\n\n## הזדמנויות מול סיכונים\n| א | ב |\n|---|---|\n| 1 | 2 |" },
  ];
  it("opening vs. latest per persona, verdict bottom line for Ronit, nothing when unchanged", () => {
    const t = positionsTable(lines);
    expect(t.map((r) => r.persona)).toEqual(["maverick", "skeptic", "strategist"]);
    expect(t[0]).toEqual({ persona: "maverick", opening: "לעבור עכשיו.", latest: "בסדר, פיילוט של שבוע ואז מעבר מלא." });
    expect(t[1]!.latest).toBeNull();
    expect(t[2]!.latest).toBe("פיילוט שבוע עם CapCut ואז החלטה.");
  });
  it("helpers strip markdown and tables and cut long text", () => {
    expect(firstSentence("| a | b |\n# כותרת\nשורה ראשונה. שנייה.")).toBe("שורה ראשונה.");
    expect(firstSentence("א".repeat(300)).length).toBe(160);
    expect(verdictBottomLine("בלי כותרות בכלל. עוד.")).toBe("בלי כותרות בכלל.");
    expect(positionsTable([])).toEqual([]);
  });
});
