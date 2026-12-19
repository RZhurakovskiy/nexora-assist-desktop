import { it, expect } from "vitest";
import { family } from "./claude";
import { meterColor, spentPercent } from "./Quota";
import { mergeLimits } from "./sessions";
it("shows package usage without rounding small charges to zero", () => {
  expect(spentPercent(0)).toBe("0%");
  expect(spentPercent((60 / 25000000) * 100)).toBe("<0,01%");
  expect(spentPercent(95.127)).toBe("95,13%");
  expect(spentPercent(100)).toBe("100%");
  expect(meterColor(69.99)).not.toBe(meterColor(70));
  expect(meterColor(70)).toBe(meterColor(89.99));
  expect(meterColor(90)).toBe(meterColor(100));
});
it("recognizes families with vendor prefixes", () => {
  expect(
    [
      "claude-sonnet-5",
      "google/gemini-pro",
      "gpt-4o",
      "deepseek-v4",
      "custom",
    ].map(family),
  ).toEqual(["Claude", "Gemini", "GPT", "DeepSeek", "API"]);
});

it("refreshes each ChatGPT window independently", () => {
  const initial = mergeLimits(
    {},
    { primary: { usedPercent: 99 }, secondary: { usedPercent: 74 } },
  );
  const week = mergeLimits(initial, { secondary: { usedPercent: 0 } }, true);
  expect(week.primary?.usedPercent).toBe(99);
  expect(week.secondary?.usedPercent).toBe(0);
  const hours = mergeLimits(initial, { primary: { usedPercent: 0 } }, true);
  expect(hours.primary?.usedPercent).toBe(0);
  expect(hours.secondary?.usedPercent).toBe(74);
});
