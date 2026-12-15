import { expect, test } from "vitest";
import { normalizeDisplay, withoutEmoji, filterEmoji } from "./display";
test("Отображение не повреждает цифры, кириллицу и код", () => {
  expect(withoutEmoji("Цена 42 ₽ 🇷🇺👍🏽👨‍👩‍👧‍👦❤️1️⃣")).toBe("Цена 42 ₽ ");
  const children = [
    { type: "text", value: "Да👍" },
    { type: "code", value: "👍" },
    { type: "inlineCode", value: "👍" },
  ];
  filterEmoji()({ type: "root", children });
  expect(children.map((x) => x.value)).toEqual(["Да", "👍", "👍"]);
});
test("Некорректный масштаб и шрифт сбрасываются", () => {
  expect(normalizeDisplay({ font: "bad", scale: 0 })).toEqual({
    font: "sans",
    scale: 100,
    hideEmoji: false,
  });
});
