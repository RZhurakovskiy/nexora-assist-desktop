import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);

  await page.addInitScript(() => {
    const profiles = Array.from({ length: 10 }, (_, i) => ({
      id: "p" + i,
      name: "Профиль " + i,
    }));
    const listeners = new Set();
    window.runtime = {
      EventsOn: (_, fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    const requests = new Map();
    window.logins = 0;
    window.complete = (id) => {
      const req = requests.get(id);
      if (!req || req.profileId !== id) throw Error("Неверный профиль");
      for (const receive of listeners) {
        receive({ ...req, seq: 1, kind: "delta", text: "Ответ " + id });
        receive({ ...req, seq: 2, kind: "completed" });
      }
    };
    window.launchCount = 0;
    window.opens = [];
    window.go = {
      browser: {
        Service: {
          Command: async (r) => {
            if (r.action === "open") {
              window.opens.push(r.url);
            }
            return {
              url: window.opens.at(-1) || "",
              error: "",
              loading: false,
            };
          },
        },
      },
      codex: {
        Accounts: {
          List: async () => profiles,
          Mode: async (id, _, project) => ({
            profileId: id,
            project,
            model: "test",
            messages: [],
          }),
          Preferences: async () => {},
          Connect: async (id) => (
            window.logins++,
            {
              profileId: id,
              model: "test",
              messages: [],
              limits: { primary: { usedPercent: id === "p0" ? 23 : 74 } },
            }
          ),
          Start: async (id, req) => {
            requests.set(id, req);
            if (req.text.startsWith("Запусти локальный сайт")) {
              if (req.skill || req.images || !req.project)
                throw Error("данные черновика попали в запуск");
              if (++window.launchCount === 1)
                throw Error("Ошибка запуска сайта");
              for (const receive of listeners) {
                receive({
                  ...req,
                  kind: "delta",
                  seq: 1,
                  text: "Готово http://localhost:5173/app",
                });
                receive({ ...req, kind: "completed", seq: 2 });
              }
              return;
            }
            if (req.project)
              for (const receive of listeners)
                receive({
                  ...req,
                  seq: 1,
                  kind: "approval",
                  text: JSON.stringify({
                    token: "once",
                    label: "Тестовая команда",
                  }),
                });
          },
          Project: async () => ({ folder: "demo", skills: ["example"] }),
          Decide: async (id, task, token, allow) => {
            const req = requests.get(id);
            if (req.taskId !== task || token !== "once" || !allow)
              throw Error();
            for (const receive of listeners) {
              receive({
                ...req,
                seq: 2,
                kind: "action",
                text: "Результат команды",
              });
              receive({ ...req, seq: 3, kind: "completed" });
            }
          },
          Logout: async () => {},
        },
      },
    };
  });
  await page.goto(app.resolvedUrls.local[0]);
  const picker = page.getByLabel("Активный профиль");
  const input = page.getByLabel("Сообщение", { exact: true });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  for (let i = 0; i < 10; i++) {
    await picker.selectOption("p" + i);
    await input.fill("Текст " + i);
    if (i === 0) {
      await page
        .locator('input[type="file"]')
        .setInputFiles({
          name: "test.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDv8OgAAAABJRU5ErkJggg==",
            "base64",
          ),
        });
      await page.getByLabel("Убрать изображение").waitFor();
    }
  }
  for (let i = 0; i < 10; i++) {
    await picker.selectOption("p" + i);
    assert.equal(await input.inputValue(), "Текст " + i);
    assert.equal(
      await page.getByLabel("Убрать изображение").count(),
      i === 0 ? 1 : 0,
    );
  }
  for (const id of ["p0", "p1"]) {
    await picker.selectOption(id);
    await click("Войти через ChatGPT");
    await page.getByText("Обновить сессию").waitFor();
    await input.fill("Вопрос " + id);
    await input.press("Enter");
    await page.getByLabel("Остановить").waitFor();
    await input.fill("Черновик " + id);
  }
  await page.evaluate(() => window.complete("p0"));
  await page.getByText(/Есть новые ответы/).waitFor();
  assert.equal(await page.locator("section").getByText("Ответ p0").count(), 0);
  await page.evaluate(() => window.complete("p1"));
  await page.getByText("Ответ p1", { exact: true }).waitFor();
  assert.match(await page.locator("footer").innerText(), /74%/);
  await picker.selectOption("p0");
  await page.getByText("Ответ p0", { exact: true }).waitFor();
  assert.equal(await input.inputValue(), "Черновик p0");
  assert.match(await page.locator("footer").innerText(), /23%/);
  assert.equal(await page.getByText(/Есть новые ответы/).count(), 0);
  await page.getByLabel("Обучение").selectOption("practice");
  const mode = page.getByLabel("Режим беседы");
  await mode.selectOption("project");
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Обучение"]'),
  );
  assert.equal(await input.inputValue(), "");
  await click("Навыки");
  await page.getByLabel("Навык", { exact: true }).selectOption("example");
  await input.fill("Проверка");
  await input.press("Enter");
  await click("Разрешить один раз");
  await page.locator("summary").filter({ hasText: "Действия" }).click();
  await page.getByText("Результат команды").waitFor();
  await input.fill("Текст проекта");
  await click("Открыть сайт");
  await click("К чату");
  assert.equal(await page.evaluate(() => window.launchCount), 0);
  await click("Запустить проект через Codex");
  await page
    .getByRole("alert")
    .filter({ hasText: "Ошибка запуска сайта" })
    .waitFor();
  assert.equal(await input.inputValue(), "Текст проекта");
  await click("Запустить проект через Codex");
  await click("Открыть сайт · http://localhost:5173/app");
  await page.waitForFunction(() => window.opens.length === 1);
  assert.deepEqual(await page.evaluate(() => window.opens), [
    "http://localhost:5173/app",
  ]);
  await click("К чату");
  assert.equal(await input.inputValue(), "Текст проекта");
  console.log("OK: open site, failed launch, retry, loopback and return");
  await mode.selectOption("chat");
  await page.getByLabel("Обучение").waitFor();
  assert.equal(await input.inputValue(), "Черновик p0");
  assert.equal(await page.evaluate(() => window.logins), 2);
  await click("Выйти из профиля");
  await picker.selectOption("p1");
  assert.equal(await input.inputValue(), "Черновик p1");
  await page.getByText("Ответ p1", { exact: true }).waitFor();
  console.log(
    "OK: 10 profiles, parallel replies, drafts, unread, limits, logout",
  );
} finally {
  await browser.close();
  await app.close();
}
