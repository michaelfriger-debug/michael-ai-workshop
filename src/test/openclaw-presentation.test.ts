import { describe, expect, it } from "vitest";
import { openClawOptions, splitThinking, underlyingModelId } from "@/lib/openclawPresentation";

describe("returned thinking content", () => {
  it("separates closed think tags from the answer", () => {
    expect(splitThinking("<think>בדיקת נתונים</think>**תשובה**")).toEqual({ reasoning: "בדיקת נתונים", answer: "**תשובה**", active: false });
  });
  it("keeps an open streamed block out of the final answer", () => {
    expect(splitThinking("<think>בדיקה</thi", true)).toEqual({ reasoning: "בדיקה", answer: "", active: true });
  });
  it("ends thinking when the final answer starts", () => {
    expect(splitThinking("<think>בדיקה</think>תשובה", true).active).toBe(false);
  });
  it("does not flash a partially streamed opening tag", () => {
    expect(splitThinking("<thi", true).answer).toBe("");
  });
  it("preserves literal think tags in code", () => {
    const code = "```html\n<think>example</think>\n``` and `<think>`";
    expect(splitThinking(code)).toEqual({ answer: code, reasoning: "", active: false });
  });
  it("preserves plain answers without inventing reasoning", () => {
    expect(splitThinking("תשובה רגילה").reasoning).toBe("");
  });
});

describe("OpenClaw model availability", () => {
  it("only enables the exact prefixed model returned by the server", () => {
    const options = openClawOptions([{ id: "deepseek/deepseek-r1", name: "DeepSeek R1", reasoning: true }], new Set(["deepseek/deepseek-r1"]));
    expect(options[0]?.id).toBe("openclaw:openrouter/deepseek/deepseek-r1");
    expect(options[0]?.available).toBe(false);
    expect(openClawOptions([{ id: "deepseek/deepseek-r1", name: "R1", reasoning: true }], new Set(["openclaw:openrouter/deepseek/deepseek-r1"]))[0]?.available).toBe(true);
  });
  it("discovers coding models without routing image models through OpenClaw", () => {
    expect(openClawOptions([{ id: "openai/test-codex", name: "Code" }, { id: "test/image", name: "Image", reasoning: true, image: true }], new Set()).map((m) => m.id)).toEqual(["openclaw:openrouter/openai/test-codex"]);
  });
  it("matches capability metadata to the underlying provider model", () => {
    expect(underlyingModelId("openclaw:openrouter/deepseek/deepseek-r1")).toBe("deepseek/deepseek-r1");
  });
});