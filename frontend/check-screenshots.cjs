// Запуск при работающем Vite. Для обоих режимов используем реальный PNG из проекта.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      locale: "ru-RU",
      viewport: { width: 1150, height: 840 },
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const file = fs.readFileSync(
      path.join(__dirname, "../screenshots/nexora-questions-c8a134.png"),
    );
    await page.addInitScript(
      (png) => {
        const listeners = new Set();
        const session = (project) => ({
          project,
          profileId: "p",
          model: "test",
          folder: project ? "C:/Работа" : undefined,
          messages: [],
        });
        window.calls = [];
        window.runtime = {
          EventsOn: (_, fn) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
          },
        };
        window.go = {
          profiles: {
            Startup: {
              Active: async () => "p",
              Appearance: async () => ({ theme: "dark" }),
              Notes: async () => [],
              CountryEnabled: async () => false,
              NotificationsEnabled: async () => false,
            },
          },
          codex: {
            Accounts: {
              List: async () => [{ id: "p", name: "Тестовый профиль" }],
              Connect: async () => session(false),
              Mode: async (_owner, _local, project) => session(project),
              Start: async (_owner, r) => {
                const text = r.project
                  ? "Окно выбора в тёмной теме.\n\n[Выбор варианта](<C:\\Работа\\screenshots\\экран 01.png>)"
                  : "Вот как выглядит карточка с вариантами ответа.\n\n![Выбор варианта](./screenshots/nexora_example.png)";
                const send = (kind, seq) =>
                  listeners.forEach((fn) => fn({ ...r, kind, text, seq }));
                send("delta", 1);
                send("completed", 2);
              },
              Screenshot: async (owner, name) => {
                window.calls.push({ owner, name });
                if (
                  name === "C:/Работа/screenshots/экран 01.png" &&
                  !window.retried
                ) {
                  window.retried = true;
                  return "";
                }
                return png;
              },
            },
          },
        };
      },
      "data:image/png;base64," + file.toString("base64"),
    );
    await page.goto("http://127.0.0.1:5173/");
    const input = page.getByLabel("Сообщение", { exact: true });
    const img = page.locator(".reply-screenshot img");
    for (const project of [false, true]) {
      if (project)
        await page.locator(".mode-switch").getByText("Nexora Code").click();
      await input.fill("Покажи скриншот окна выбора");
      await input.press("Enter");
      if (project) await page.locator(".image-retry").click();
      await img.waitFor();
      await img.evaluate((el) => el.decode());
      assert.equal(
        await img.evaluate((el) => el.naturalWidth),
        file.readUInt32BE(16),
      );
      assert.equal(await img.count(), 1);
      if (!project && process.env.NEXORA_SCREENSHOT_PREVIEW)
        await page.screenshot({ path: process.env.NEXORA_SCREENSHOT_PREVIEW });
      await img.click();
      await page.locator(".image-viewer img").waitFor();
      assert.equal(
        await page.getByLabel("Скачать снимок").getAttribute("download"),
        project ? "экран 01.png" : "nexora_example.png",
      );
      await page.getByLabel("Исходный размер").click();
      await page.locator('.image-canvas[data-zoom="true"]').waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".image-viewer").waitFor({ state: "detached" });
    }
    await page
      .locator(".mode-switch")
      .getByText("Чат", { exact: true })
      .click();
    await img.waitFor();
    assert.deepEqual(await page.evaluate(() => window.calls), [
      { owner: "p", name: "./screenshots/nexora_example.png" },
      { owner: "p", name: "C:/Работа/screenshots/экран 01.png" },
      { owner: "p", name: "C:/Работа/screenshots/экран 01.png" },
      { owner: "p", name: "./screenshots/nexora_example.png" },
    ]);
    assert.deepEqual(errors, []);
    console.log(
      "PNG в чате и Nexora Code, увеличение, повторная загрузка и возврат в чат проверены",
    );
  } finally {
    await browser.close();
  }
})();
