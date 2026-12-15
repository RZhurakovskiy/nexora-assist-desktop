import { it, expect } from "vitest";
import { mergeLimits } from "./sessions";
import { outdated, period, timeLeft } from "./Quota";
import { parseVisual } from "./Appearance";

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
it("imports only validated appearance values", () => {
  const v = {
    version: 1,
    width: 300,
    theme: "graphite",
    display: { font: "sans", scale: 100, hideEmoji: false },
  };
  expect(
    parseVisual(JSON.stringify({ ...v, profile: "x", fullAccess: true })),
  ).toEqual(v);
  for (const change of [
    { width: 800 },
    { version: 2 },
    { theme: "url(x)" },
    { display: { ...v.display, scale: 70 } },
    { display: { ...v.display, font: "custom" } },
  ])
    expect(() => parseVisual(JSON.stringify({ ...v, ...change }))).toThrow();
});
