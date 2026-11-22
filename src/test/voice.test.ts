import { describe, expect, it } from "vitest";
import { speechText } from "@/lib/voice";

describe("speechText", () => {
  it("drops code blocks and markdown so only words are read aloud", () => {
    expect(speechText("**שלום** [מנהל](/manager)\n```js\nx=1\n```\n- חלב")).toBe("שלום מנהל חלב");
  });
});
