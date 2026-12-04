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
