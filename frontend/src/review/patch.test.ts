import { test, expect } from "vitest";
import { fromAnswer, linesOf, summarize } from "./patch";

test("заголовки участков не влияют на статистику", () => {
  const f = summarize({
    path: "a.ts",
    patch:
      "--- a/a.ts\n+++ b/a.ts\n@@ -5,2 +5,3 @@\n a\n-x1\n+x2\n+x3\n@@ -50 +51 @@\n-a\n+b\n",
  });
  expect([f.plus, f.minus]).toEqual([3, 2]);
  const rows = linesOf(f.hunks[0], true);
  expect(rows[1][0]).toMatchObject({ left: 6, marks: [[1, 2]] });
  expect(rows[2][0]).toBeUndefined();
  expect(rows[2][1]?.right).toBe(7);
  expect(linesOf(f.hunks[1], false).map(([v]) => [v?.left, v?.right])).toEqual([
    [50, undefined],
    [undefined, 51],
  ]);
});
test("сводка хода заменяет отдельные события правки", () => {
  const patch = "@@ -1 +1 @@\n-old\n+new\n";
  const actions = ["Команда · test", "C:\\repo\\a.ts\n" + patch];
  expect(fromAnswer(undefined, actions, "C:\\repo")[0].path).toBe("a.ts");
  const files = fromAnswer(
    "diff --git a/a b/a\n--- a/a\n+++ b/a\n" +
      patch +
      "diff --git a/b b/b\n--- a/b\n+++ /dev/null\n@@ -1 +0,0 @@\n-test\n",
    actions,
  );
  expect(files.map((f) => f.path)).toEqual(["a", "b"]);
  expect(fromAnswer("", actions)).toEqual([]);
});
