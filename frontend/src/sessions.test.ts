import { it, expect } from "vitest";
import { mergeLimits } from "./sessions";
import { limitNotice, outdated, period, timeLeft } from "./Quota";

it("показывает предупреждение только для актуальных лимитов и учитывает оба окна", () => {
  const quota = mergeLimits(
    {},
    {
      primary: { usedPercent: 93, windowDurationMins: 300, resetsAt: 3601 },
      secondary: {
        usedPercent: 50,
        windowDurationMins: 10080,
        resetsAt: 86401,
      },
    },
    false,
    1000,
  );
  expect(limitNotice(quota, 1000)).toMatchObject({
    title: "Осталось 7% лимита",
    details: ["5 часов · Сброс через 1 ч"],
  });
  const weekly = mergeLimits(
    quota,
    { secondary: { usedPercent: 100 } },
    true,
    1000,
  );
  expect(limitNotice(weekly, 1000)).toMatchObject({
    expired: true,
    details: ["Неделя · Сброс через 1 дн."],
  });
  const both = mergeLimits(
    weekly,
    { primary: { usedPercent: 100 } },
    true,
    1000,
  );
  expect(limitNotice(both, 1000)?.details).toHaveLength(2);
  expect(limitNotice(both, 3601000)).toBeUndefined();
  expect(limitNotice(mergeLimits(both, undefined), 1000)).toBeUndefined();
  expect(
    limitNotice(mergeLimits({}, { primary: { usedPercent: 89 } }), Date.now()),
  ).toBeUndefined();
});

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
