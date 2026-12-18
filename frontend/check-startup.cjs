// При работающем Vite. Вход и лимиты удерживаем до явного разрешения из теста.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      locale: "ru-RU",
      viewport: { width: 1110, height: 740 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      const listeners = new Set();
      const ids = location.search ? ["a"] : ["a", "b", "c", "d", "e"];
      window.calls = { connect: [], requests: [], limits: [] };
      window.runtime = {
        EventsOn: (_, fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
      window.emit = (e) => listeners.forEach((fn) => fn(e));
      window.go = {
        profiles: {
          Startup: {
            Active: async () => "a",
            Appearance: async () => ({ theme: "dark" }),
          },
        },
        codex: {
          Accounts: {
            List: async () => ids.map((id) => ({ id, name: "Профиль " + id })),
            Connect: async (id, local) => {
              window.calls.connect.push([id, local]);
              if (window.calls.connect.length === 1)
                await new Promise((ok, fail) => {
                  window.finish = ok;
                  window.cancel = fail;
                });
              return {
                profileId: id,
                model: "test",
                conversationId: "chat-" + id,
                messages: [],
              };
            },
            Cancel: async () => window.cancel("context canceled"),
            Limits: async (id) => {
              window.calls.limits.push(id);
              if (id === "e" && window.calls.limits.length === 1)
                await new Promise((ok) => (window.finishLimits = ok));
              return { primary: { usedPercent: 30, windowDurationMins: 300 } };
            },
            Start: async (id, request) => {
              window.calls.requests.push([id, request.threadId, request.text]);
            },
          },
        },
      };
    });
    const home = "http://127.0.0.1:5173/";
    const draft = page.getByLabel("Сообщение", { exact: true });
    await page.goto(home);
    await page.getByTitle("Профиль e", { exact: true }).click();
    const chosen = page.locator(
      '#sidebar .profile-cards button[aria-pressed="true"]',
    );
    await chosen.getByText("Загружаем лимиты…").waitFor();
    await draft.fill("Проверка");
    await draft.press("Enter");
    await page.waitForFunction(() => window.calls.requests.length > 0);
    const pending = await page.evaluate(() => window.calls);
    assert.deepEqual(
      pending.connect.map(([id]) => id),
      ["a", "e"],
    );
    assert.deepEqual(pending.limits, ["e"]);
    assert.deepEqual(pending.requests, [
      ["e", pending.connect[1][1], "Проверка"],
    ]);
    await page.evaluate(() => {
      window.emit({
        kind: "limits",
        profileId: "e",
        limits: { primary: { usedPercent: 15, windowDurationMins: 300 } },
      });
      window.finishLimits();
      window.finish();
    });
    await page.waitForFunction(() => window.calls.limits.length === 5);
    await chosen.getByText("85%").waitFor();
    assert.equal(await chosen.getAttribute("title"), "Профиль e");
    const done = await page.evaluate(() => window.calls);
    assert.deepEqual(
      done.connect.map(([id]) => id),
      ["a", "e", "b", "c", "d"],
    );
    assert.deepEqual(done.requests, pending.requests);

    await page.goto(home + "?retry");
    await page.getByRole("button", { name: "Отменить" }).click();
    await page.getByRole("button", { name: "Повторить подключение" }).click();
    await draft.fill("Повтор");
    await draft.press("Enter");
    await page.waitForFunction(() => window.calls.requests.length > 0);
    const retry = await page.evaluate(() => window.calls);
    assert.deepEqual(retry.connect, [
      ["a", 1],
      ["a", 1],
    ]);
    assert.deepEqual(retry.limits, ["a"]);
    assert.deepEqual(retry.requests, [["a", 1, "Повтор"]]);
    assert.deepEqual(errors, []);
    console.log(
      "Проверены выбор профиля, отложенные лимиты, отмена и повторное подключение",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
