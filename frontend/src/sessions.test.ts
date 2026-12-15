import { it, expect } from "vitest";
import { mergeLimits } from "./sessions";
import { outdated, period, timeLeft } from "./Quota";

it("distinguishes missing, exhausted and stale windows", () => {
  const empty = mergeLimits(
    {},
    { primary: { usedPercent: null }, secondary: { usedPercent: 103 } },
  );
  expect(empty).toEqual({});
  const previous = mergeLimits(
    {},
    {
      primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 500 },
      secondary: { usedPercent: 0 },
    },
    false,
    100,
  );
  expect(previous.primary?.usedPercent).toBe(100);
  expect(outdated(previous.primary!, 101)).toBeFalsy();
  expect(outdated(previous.primary!, 500000)).toBeTruthy();
  expect(mergeLimits(previous, undefined).primary?.stale).toBe(true);
  const patch = mergeLimits(
    previous,
    { primary: { usedPercent: 20 } },
    true,
    200,
  );
  expect(patch.primary?.windowDurationMins).toBe(300);
  expect(patch.secondary).toBe(previous.secondary);
  expect(period(10080, "")).toBe("Неделя");
  expect(timeLeft(3660, 0)).toBe("1 ч 1 м");
});
