import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ThinkingMessage } from "@/components/app/ThinkingMessage";

afterEach(cleanup);

it("automatically opens during returned thinking and closes on the final answer, with manual reopening", () => {
  const view = render(<ThinkingMessage content="<think>בדיקת נתונים" streaming />);
  const trigger = screen.getByRole("button", { name: "תהליך חשיבה" });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  view.rerender(<ThinkingMessage content="<think>בדיקת נתונים</think>תשובה סופית" streaming />);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
});