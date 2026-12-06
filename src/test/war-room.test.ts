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
