import { expect, test } from "vitest";
import { isLight, preference } from "./theme";

test("первый запуск и неизвестная настройка следуют за системой", () => {
  for (const stored of [null, "system", "unknown"]) {
    expect(isLight(preference(stored), true)).toBe(false);
    expect(isLight(preference(stored), false)).toBe(true);
  }
});

test("явный выбор сохраняет приоритет при изменении системной темы", () => {
  for (const dark of [true, false]) {
    expect(isLight(preference("dark"), dark)).toBe(false);
    expect(isLight(preference("light"), dark)).toBe(true);
  }
});
