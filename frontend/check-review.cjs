// При работающем Vite. Вызовы движка и откат изолированы от рабочей папки.
const { chromium } = require("playwright-core");
const { createTwoFilesPatch } = require("diff");
const assert = require("node:assert/strict");
const before = [
  'import { useState } from "react";',
  'import { findFiles } from "./search";',
  "",
  "export function useSearch(files: FileEntry[]) {",
  '  const [query, setQuery] = useState("");',
  "  const maxResults = 10;",
  "",
  "  const results = findFiles(files, query);",
  "  const visible = results.slice(0, maxResults);",
  "",
  "  function clearSearch() {",
  '    setQuery("");',
  "  }",
  "",
  "  return {",
  "    query,",
  "    setQuery,",
  "    results: visible,",
  "    hasMore: results.length > 10,",
  "    clearSearch,",
  "  };",
  "}",
  "",
].join("\n");
const after = before
  .replace("useState }", "useMemo, useState }")
  .replace(" = 10;", " = 25;")
  .replace(
    "  const results = findFiles(files, query);",
    "  const value = query.trim();\n  const results = useMemo(\n    () => findFiles(files, value),\n    [files, value],\n  );",
  )
  .replace(" > 10", " > maxResults");
const data = [
  ["src/hooks/useSearch.ts", before, after],
  ["src/hooks/useFiles.ts", "return data;\n", "return data.filter(Boolean);\n"],
  [
    "src/components/Search.tsx",
    "<input />\n",
    '<input\n  type="search"\n  value={query}\n/>\n',
  ],
  [
    "src/components/Search.css",
    "input {\n  border: none;\n}\n",
    "input {\n  border: 1px solid var(--line);\n  border-radius: 8px;\n}\n",
  ],
  [
    "src/search.ts",
    "return files;\n",
    "return files.filter(file =>\n  file.name.includes(query)\n);\n",
  ],
  [
    "tests/search.test.ts",
    "",
    "test('empty query', () => {\n  expect(findFiles([], '')).toEqual([]);\n});\n",
  ],
  [
    "package.json",
    '{\n  "version": "1.1.0"\n}\n',
    '{\n  "version": "1.2.0"\n}\n',
  ],
  ["README.md", "# Search\n", "# Search\n\nQuick file search.\n"],
].map(([path, a, b], i) => ({
  path,
  version: String(i + 1),
  patch:
    "diff --git a/" +
    path +
    " b/" +
    path +
    "\n" +
    createTwoFilesPatch("a/" + path, "b/" + path, a, b).replace(/^=+\n/m, ""),
}));
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const theme of ["dark", "light"]) {
      const p = await browser.newPage({
        locale: "ru-RU",
        viewport: { width: theme === "dark" ? 1360 : 1100, height: 800 },
      });
      const errors = [];
      p.on("pageerror", (err) => {
        errors.push(err.message);
        console.error(err);
      });
      p.setDefaultTimeout(7500);
      await p.addInitScript(
        ({ theme, data }) => {
          const callbacks = [];
          window.runtime = {
            EventsOn: (_, fn) => {
              callbacks.push(fn);
              return () => {};
            },
          };
          window.calls = 0;
          window.go = {
            profiles: {
              Startup: {
                Active: async () => "p",
                Appearance: async () => ({ theme }),
                NotificationsEnabled: async () => false,
              },
            },
            codex: {
              Accounts: {
                List: async () => [{ id: "p", name: "Тест" }],
                Connect: async () => ({
                  profileId: "p",
                  model: "test",
                  project: true,
                  folder: "project",
                  messages: [],
                }),
                Project: async () => ({ folder: "project", skills: [] }),
                ProjectChanges: async () => {
                  window.calls++;
                  return data;
                },
                UndoChange: async (...args) => {
                  window.undo = args;
                },
                SelectDetectedProject: async (_, task, path) => ({
                  task,
                  folder: path || "project",
                  defaultFolder: !path,
                  options: path ? [path] : null,
                  pending: false,
                }),
                Start: async (_, r) => {
                  let seq = 0;
                  window.sendEvent = (kind, text) => {
                    seq++;
                    callbacks.forEach((fn) => fn({ ...r, kind, seq, text }));
                  };
                  window.site = (pending, multiple = false) => {
                    const folder = "Desktop/Test Site";
                    window.sendEvent(
                      "project",
                      JSON.stringify({
                        task: r.taskId,
                        folder: multiple ? "project" : folder,
                        options: multiple
                          ? [folder, "C:\\Nexora\\projects\\p\\Test Two"]
                          : [folder],
                        defaultFolder: multiple,
                        pending,
                      }),
                    );
                  };
                  window.emitDiff = () => {
                    seq++;
                    callbacks.forEach((fn) =>
                      fn({ ...r, kind: "diff", seq, text: data[1].patch }),
                    );
                  };
                },
              },
            },
          };
        },
        { theme, data },
      );
      await p.goto("http://127.0.0.1:5173/");
      const open = () =>
        p.getByLabel("Изменения проекта", { exact: true }).first().click();
      await open();
      await p.locator(".rv-cell mark").first().waitFor({ state: "attached" });
      assert.equal(await p.locator(".rv-top .rv-stats").textContent(), "+24−9");
      await p.waitForTimeout(330);
      const checkSize = async () =>
        assert.deepEqual(await p.locator(".review-drawer").boundingBox(), {
          x: 0,
          y: 0,
          ...p.viewportSize(),
        });
      await checkSize();
      assert.equal(await p.locator(".rv-hunk").count(), 2);
      assert.equal(await p.locator(".rv-tree button").count(), 8);
      if (process.env.NEXORA_REVIEW)
        await p.locator(".review-drawer").screenshot({
          path: "screenshots/nexora-review-" + theme + "-b731.png",
        });
      await p.getByTitle("Следующий участок").click();
      await p.getByText(/^Участок 2 из/).waitFor();
      await p.getByText("Откатить участок").last().click();
      assert.equal(await p.evaluate(() => window.undo), undefined);
      await p.getByText("Отмена", { exact: true }).click();
      await p.getByText("Откатить файл").click();
      await p.getByText("Подтвердить откат").click();
      await p.waitForFunction(() => window.undo);
      assert.deepEqual(await p.evaluate(() => window.undo), [
        "p",
        "1",
        -1,
        true,
      ]);
      await p.setViewportSize({ width: 1800, height: 960 });
      await checkSize();
      await p.setViewportSize({ width: 840, height: 540 });
      await checkSize();
      await p.getByTitle("Рядом", { exact: true }).click();
      assert(
        await p
          .locator(".review-drawer")
          .evaluate((el) => el.clientWidth >= el.scrollWidth),
      );
      await p.getByTitle("Построчно").click();
      await p.keyboard.press("Escape");
      await p.locator(".review-drawer").waitFor({ state: "hidden" });
      const draft = p.getByLabel("Сообщение", { exact: true });
      await draft.fill("Проверить поиск");
      await draft.press("Enter");
      await p.waitForFunction(() => window.emitDiff !== undefined);
      await open();
      await p.locator(".rv-cell").first().waitFor();
      const n = await p.evaluate(() => window.calls);
      await p.waitForFunction((n) => window.calls > n, n);
      await p.getByText("Последний ответ", { exact: true }).click();
      await p.evaluate(() => window.emitDiff());
      await p.locator(".rv-tree button").getByText("useFiles.ts").waitFor();
      assert.equal(await p.locator(".rv-tree button").count(), 1);
      await p.keyboard.press("Escape");
      await p.evaluate(() => window.site(true));
      await p.getByText("Найден проект Test Site").waitFor();
      await p.evaluate(() => {
        window.site(false);
        window.sendEvent("completed", "");
      });
      await p.getByText("Подключён проект Test Site").waitFor();
      assert.equal(await p.locator(".project-folder").innerText(), "Test Site");
      await p.locator(".detected-project button").click();
      await p.locator(".project-folder").getByText("Папка профиля").waitFor();
      await p.evaluate(() => delete window.sendEvent);
      await draft.fill("Проверить выбор");
      await draft.press("Enter");
      await p.waitForFunction(() => window.sendEvent !== undefined);
      await p.evaluate(() => {
        window.site(false, true);
        window.sendEvent("completed", "");
      });
      await p.getByText("Рабочий стол / Test Site").waitFor();
      const option = p.getByText("Папка профиля / Test Two");
      assert.equal(
        await option.getAttribute("title"),
        "Папка профиля / Test Two",
      );
      await option.click();
      await p.getByText("Подключён проект Test Two").waitFor();
      assert.equal(
        await p.locator(".detected-project .caption").textContent(),
        "Папка профиля / Test Two",
      );
      await p.evaluate(() => delete window.sendEvent);
      await p.locator(".project-launch").click();
      await p.waitForFunction(() => window.sendEvent !== undefined);
      await p.evaluate(() => {
        window.sendEvent("delta", "http://127.0.0.1:3000/");
        window.sendEvent("completed", "");
      });
      const site = p.getByText("Открыть сайт · http://127.0.0.1:3000/");
      await site.waitFor();
      for (const width of [840, 1440]) {
        await p.setViewportSize({ width, height: 720 });
        const link = await site.boundingBox();
        const tools = await p.locator(".project-tools").boundingBox();
        assert.equal(tools.y - link.y - link.height, 8);
      }
      assert.deepEqual(errors, []);
      await p.close();
      console.log(theme, "OK");
    }
  } finally {
    await browser.close();
  }
})();
