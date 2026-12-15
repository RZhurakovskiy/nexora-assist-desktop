// При работающем Vite. Все профили и события тестовые.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage({ viewport: { width: 1110, height: 740 } });
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    p.setDefaultTimeout(10000);
    await p.addInitScript(() => {
      let notes = ["Старая запись"],
        attempt = 0;
      const listeners = new Set();
      window.runtime = {
        EventsOn: (_, fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
      window.emit = (e) => listeners.forEach((fn) => fn(e));
      window.reply = {};
      const quota = (usedPercent) => ({
        primary: {
          usedPercent,
          windowDurationMins: 300,
          resetsAt: Math.floor(Date.now() / 1000) + 6500,
        },
        secondary: {
          usedPercent: 54,
          windowDurationMins: 10080,
          resetsAt: Math.floor(Date.now() / 1000) + 317000,
        },
      });
      window.go = {
        main: {
          ChatFiles: {
            Save: async (format, text) => {
              window.saved = { format, text };
              return true;
            },
          },
        },
        profiles: {
          Startup: {
            Active: async () => "p",
            Appearance: async () => ({ theme: "dark" }),
            Notes: async () => notes,
            SaveNotes: async (n) => (notes = n),
            CountryEnabled: async () => false,
            NotificationsEnabled: async () => true,
          },
        },
        codex: {
          Accounts: {
            List: async () => [
              { id: "p", name: "Работа" },
              { id: "q", name: "Личный" },
            ],
            Project: async () => ({
              folder: "profile/projects",
              defaultFolder: true,
              skills: ["design", "local-test"],
              changed: false,
            }),
            Connect: async (id, n, login) => {
              if (id === "p" && login)
                await new Promise((r) => (window.finishRefresh = r));
              if (id === "q" && !login) {
                if (attempt++ === 0 && !location.search)
                  await new Promise((r) => (window.release = r));
                else if (attempt === 1) throw "Сбой";
                else throw "Необходимо войти в профиль.";
              }
              return {
                profileId: id,
                model: "test",
                project: true,
                folder: "profile/projects",
                defaultFolder: true,
                messages: [],
                limits: quota(id === "p" ? 15 : 78),
              };
            },
            Limits: async (id) => quota(id === "p" ? 30 : 90),
            Start: async (id, r) => {
              window.request = r;
              let seq = 0;
              window.reply[id] = (kind, text = "") =>
                window.emit({ ...r, kind, text, seq: ++seq });
            },
            Steer: async (id, task, text) => (window.extra = text),
            Logout: async () => {},
            Decide: async (id) => window.reply[id]("approval"),
          },
        },
      };
    });
    await p.goto("http://127.0.0.1:5173/");
    const draft = p.getByLabel("Сообщение", { exact: true }),
      cards = p.locator("#sidebar .profile-cards button"),
      first = cards.first(),
      second = cards.last();
    const click = (name) => p.getByText(name, { exact: true }).click();
    const reply = (id, kind, text) =>
      p.evaluate(([id, k, t]) => window.reply[id](k, t), [id, kind, text]);
    await click("Папка профиля");
    await click("Навыки");
    await p.getByLabel("Поиск навыков").fill("LOCAL");
    await p.getByText("local-test", { exact: true }).waitFor();
    assert.equal(await p.getByText("design", { exact: true }).count(), 0);
    await p.keyboard.press("Escape");
    await draft.fill("Проверка обновления");
    await click("Обновить сессию");
    await p.getByText("Обновляем сессию…").waitFor();
    await p.evaluate(() => window.finishRefresh());
    await p.getByText("Сессия обновлена").waitFor();
    assert.equal(await draft.inputValue(), "Проверка обновления");
    await click("С подтверждением");
    await click("Отмена");
    await click("С подтверждением");
    await click("Дать полный доступ");
    await click("Полный доступ");
    await draft.fill("Черновик");
    await second.click();
    assert.equal(await draft.inputValue(), "Черновик");
    await first.click();
    await p.evaluate(() => window.release());
    await second.getByText("22%").waitFor();
    assert.equal(await first.getAttribute("aria-pressed"), "true");
    if (process.env.NEXORA_PREVIEW)
      await p.screenshot({ path: "screenshots/nexora-stage8-chat-712d.png" });
    await click("Настройки");
    await p.getByLabel("Имя профиля").fill("Проект");
    await p.locator(".personal button").click();
    await click("Память помощника");
    await p.locator(".memory textarea").fill("Пиши коротко");
    await click("Добавить в память");
    await p.getByText("Пиши коротко").waitFor();
    await p.keyboard.press("Escape");
    await first.getByText("Проект").waitFor();
    await second.click();
    await click("Настройки");
    await click("Память помощника");
    await p.getByLabel("Удалить запись 2").click();
    await p.getByText("Пиши коротко").waitFor({ state: "hidden" });
    await p.getByText("Старая запись").waitFor();
    await p.keyboard.press("Escape");
    await draft.fill("Второй запрос");
    await draft.press("Enter");
    await first.click();
    await draft.press("Enter");
    await p.waitForFunction(() => window.reply.p && window.reply.q);
    assert.equal(await p.evaluate(() => window.request.fullAccess), false);
    await draft.fill("Ещё");
    await p.getByLabel("Дополнить текущую задачу").click();
    await p.waitForFunction(() => window.extra === "Ещё");
    await reply("q", "delta", "Текст второго ответа");
    await reply("q", "completed");
    await second.getByText("10%").waitFor();
    await p.evaluate(() =>
      window.emit({
        profileId: "q",
        kind: "limits",
        limits: { primary: { usedPercent: 100 } },
      }),
    );
    await second.getByText("0%", { exact: true }).waitFor();
    await second.getByText("Неделя").waitFor();
    await reply("p", "delta", "Исправил цвет кнопки.");
    await reply(
      "p",
      "action",
      "src/button.css\n@@ -3,1 +3,1 @@\n-color: red;\n+color: blue;",
    );
    await p.locator(".actions > summary").click();
    await p.locator(".patch .plus").last().waitFor();
    await reply(
      "p",
      "approval",
      JSON.stringify({
        token: "once",
        label: "test ".repeat(1200),
        reason: "Длинная команда",
      }),
    );
    for (const name of ["Отклонить", "Разрешить один раз"]) {
      const box = await p.getByText(name, { exact: true }).boundingBox();
      assert(box.y > 0 && box.y + box.height <= 740);
    }
    await click("Отклонить");
    await reply(
      "p",
      "approval",
      JSON.stringify({
        token: "once",
        label: "npm run test",
        reason: "Проверить изменения кнопки в тестах интерфейса.",
      }),
    );
    await p.getByText("npm run test", { exact: true }).waitFor();
    await p.waitForTimeout(220);
    if (process.env.NEXORA_PREVIEW)
      await p.screenshot({ path: "screenshots/nexora-stage8-diff-712d.png" });
    await click("Разрешить один раз");
    await reply("p", "completed");
    await p.getByText(/Время выполнения/).waitFor();
    await first.getByText("70%").waitFor();
    await second.click();
    await p.getByText("Текст второго ответа").waitFor();
    for (const format of ["txt", "json"]) {
      await p.getByLabel("Скачать чат").click();
      await p
        .getByText(
          format === "txt"
            ? "TXT · Текст переписки"
            : "JSON · Структура сообщений",
        )
        .click();
      await p.getByRole("dialog").waitFor({ state: "hidden" });
      const data = await p.evaluate(() => window.saved);
      assert.equal(data.format, format);
      assert(data.text.includes("Текст второго ответа"));
      assert(!data.text.includes("Исправил цвет кнопки"));
    }
    await click("Выйти из профиля");
    await click("Войти через ChatGPT");
    await draft.waitFor();
    await click("С подтверждением");
    await click("Дать полный доступ");
    await draft.fill("Проверка доступа");
    await draft.press("Enter");
    await p.waitForFunction(() => window.request.fullAccess);
    await reply("q", "completed");
    await p.goto("http://127.0.0.1:5173/?retry");
    await second.getByText("Повторить подключение").waitFor();
    await second.click();
    await second.getByText("Войти").waitFor();
    await second.click();
    await click("Войти через ChatGPT");
    await draft.waitFor();
    await p.reload();
    await first.getByText("Проект").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "sessions, memory, parallel replies, limits, steer, diff, approval, login OK",
    );
  } finally {
    await browser.close();
  }
})();
