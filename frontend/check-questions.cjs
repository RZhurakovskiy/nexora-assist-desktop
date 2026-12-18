// Запуск при работающем Vite. Вызовы движка заменены локальными событиями.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [theme, width] of [
      ["graphite", 1140],
      ["light", 840],
    ]) {
      const p = await browser.newPage({ locale: "ru-RU", viewport: { width, height: 820 } });
      p.setDefaultTimeout(5000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.addInitScript((theme) => {
        const listeners = new Set();
        window.runtime = {
          EventsOn: (_, fn) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
          },
        };
        window.sent = [];
        window.steers = [];
        window.answers = [];
        window.go = {
          profiles: {
            Startup: {
              Active: async () => "test",
              Appearance: async () => ({ theme }),
              NotificationsEnabled: async () => false,
            },
          },
          codex: {
            Accounts: {
              List: async () => [{ id: "test", name: "Профиль 1" }],
              Connect: async () => ({
                profileId: "test",
                model: "gpt-6.3-astra",
                project: theme === "graphite",
                defaultFolder: true,
                messages: [],
                limits: {
                  primary: { usedPercent: 64, windowDurationMins: 300 },
                  secondary: { usedPercent: 16, windowDurationMins: 10080 },
                },
              }),
              Limits: async () => ({}),
              Start: async (_, r) => {
                window.sent.push(r);
                let seq = 0;
                window.emit = (kind, text = "") => {
                  const event = { ...r, seq: ++seq, kind, text };
                  for (const fn of listeners) fn(event);
                };
                window.ask = (id, questions) =>
                  window.emit(
                    "question",
                    JSON.stringify({
                      id,
                      questions,
                      role: "assistant",
                      attachments: [],
                      text: questions.map((q) => q.title).join("\n"),
                    }),
                  );
              },
              Steer: async (owner, task, text, images) => {
                if (window.rejectChoice) throw Error("Повторите отправку");
                window.steers.push({ owner, task, text, images });
              },
              AnswerQuestions: async (owner, task, id, answers) => {
                if (window.rejectChoice) throw Error("Повторите отправку");
                window.answers.push({ owner, task, id, answers });
                window.emit("inputClosed", JSON.stringify({ id, answers }));
              },
            },
          },
        };
      }, theme);
      await p.goto("http://127.0.0.1:5173/");
      const box = p.getByLabel("Сообщение", { exact: true });
      const send = p.locator(".send");
      const card = p.locator(".question-card");
      const click = (name) =>
        card.getByRole("button", { name, exact: true }).click();
      const photo = () =>
        p.locator(".composer input[type=file]").setInputFiles({
          name: "test.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        });
      await box.waitFor();
      assert(await send.isDisabled());
      await box.fill(
        "Создай папку на рабочем столе и напиши небольшой сайт на Next.js",
      );
      await box.press("Enter");
      await p.waitForFunction(() => window.sent.length === 1);
      await p.evaluate(() => {
        window.emit(
          "delta",
          "Проверю, где находится рабочий стол и установлен ли Node.js.",
        );
        const q = [
          {
            title: "Подойдёт сайт фотостудии с выбором освещения для съёмки?",
            options: ["Да, фотостудия", "Лучше личная визитка"],
          },
          { title: "Как назвать сайт?" },
        ];
        window.ask("q1", q);
        window.ask("q1", q);
      });
      await card.waitFor();
      assert.equal(await card.count(), 1);
      assert(await card.getByText("Далее").isDisabled());
      await click("Да, фотостудия");
      await click("Лучше личная визитка");
      await card.locator("textarea").fill("В светлых тонах");
      if (process.env.NEXORA_QUESTIONS && theme === "graphite") {
        await card.locator("textarea").blur();
        await p.waitForTimeout(210);
        await card.screenshot({ path: process.env.NEXORA_QUESTIONS });
      }
      await click("Далее");
      await card.locator("textarea").fill("Ракурс");
      await click("Назад");
      assert.equal(
        await card.locator("textarea").inputValue(),
        "В светлых тонах",
      );
      await click("Далее");
      await box.fill("Другой черновик");
      assert.equal(await p.evaluate(() => window.steers.length), 0);
      await p.evaluate(() => (window.rejectChoice = true));
      await click("Отправить ответ");
      await p.getByText(/Приём дополнения не подтверждён/).waitFor();
      assert.equal(await card.locator("textarea").inputValue(), "Ракурс");
      await p.evaluate(() => (window.rejectChoice = false));
      await click("Отправить ответ");
      await p.locator(".addition-receipt").waitFor();
      assert.equal(
        await p.evaluate(() => window.steers[0].text),
        "1. Лучше личная визитка\nВ светлых тонах\n\n2. Ракурс",
      );
      assert.equal(await box.inputValue(), "Другой черновик");
      await p.evaluate(() => {
        window.emit("delta", "Продолжаю.");
        window.ask("q2", [
          { title: "Выберите цвет", options: ["Синий", "Серый"] },
        ]);
        window.emit("delta", "Можно указать свой вариант.");
        window.emit("completed");
      });
      await card.waitFor();
      assert.equal(await p.locator(".question-past").count(), 1);
      assert(await card.getByText("Отправить ответ").isDisabled());
      await card.getByLabel("Свой ответ").fill("Сиреневый");
      await photo();
      await p.locator("footer .attachment").waitFor();
      await click("Отправить ответ");
      await p.waitForFunction(() => window.sent.length === 2);
      assert.equal(await p.evaluate(() => window.sent[1].text), "Сиреневый");
      assert.equal(await p.evaluate(() => window.sent[1].images), undefined);
      assert.equal(await box.inputValue(), "Другой черновик");
      await p.evaluate(() => window.emit("completed"));
      await box.fill("");
      await send.click();
      await p.waitForFunction(() => window.sent.length === 3);
      assert.equal(await p.evaluate(() => window.sent[2].text), "");
      assert.equal(await p.evaluate(() => window.sent[2].images.length), 1);
      await photo();
      await p.locator("footer .attachment").waitFor();
      await box.press("Enter");
      await p.waitForFunction(() => window.steers.length === 2);
      assert.equal(await p.evaluate(() => window.steers[1].images.length), 1);
      await p.evaluate(() => window.emit("completed"));
      await p.locator("footer .attachment").waitFor({ state: "detached" });
      await photo();
      await p.locator("footer .attachment").waitFor();
      await box.press("Enter");
      await p.waitForFunction(() => window.sent.length === 4);
      await p.evaluate(() => window.emit("failed"));
      await p.locator("footer .attachment").waitFor();
      assert.equal(await p.locator(".user .attachment").count(), 3);
      await box.fill("Уточни палитру");
      await send.click();
      await p.waitForFunction(() => window.sent.length === 5);
      await p.evaluate(() => {
        window.emit(
          "input",
          JSON.stringify({
            id: "pick",
            role: "assistant",
            questions: [
              {
                title: "Какая палитра?",
                options: ["Светлая", "Тёмная"],
                descriptions: ["Белый фон", "Чёрный фон"],
              },
              { title: "Какой акцент?" },
            ],
          }),
        );
      });
      await card.getByText("Белый фон").waitFor();
      assert(await card.getByText("Далее").isDisabled());
      await box.fill("Оставить черновик");
      await box.press("Enter");
      assert(await send.isDisabled());
      await card.locator(".question-option").first().click();
      await card.locator("textarea").fill("Без теней");
      await click("Далее");
      await card.locator("textarea").fill("Синий");
      await p.evaluate(() => (window.rejectChoice = true));
      await click("Отправить ответ");
      await card.getByRole("alert").waitFor();
      assert.equal(await card.locator("textarea").inputValue(), "Синий");
      await p.evaluate(() => (window.rejectChoice = false));
      await click("Отправить ответ");
      await card.waitFor({ state: "detached" });
      assert.deepEqual(await p.evaluate(() => window.answers), [
        {
          owner: "test",
          task: await p.evaluate(() => window.sent[4].taskId),
          id: "pick",
          answers: [["Светлая", "Без теней"], ["Синий"]],
        },
      ]);
      assert.equal(await p.evaluate(() => window.steers.length), 2);
      assert.equal(await p.evaluate(() => window.sent.length), 5);
      await p.evaluate(() => {
        window.emit("delta", "Палитра выбрана.");
        window.emit("completed");
      });
      await p.getByText("Палитра выбрана.").waitFor();
      assert.equal(await box.inputValue(), "Оставить черновик");
      assert.equal(
        await p
          .locator("section")
          .evaluate((el) => el.scrollWidth > el.clientWidth),
        false,
      );
      assert.deepEqual(errors, []);
      console.log(
        theme,
        "questions, drafts, image-only requests and follow-ups OK",
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})();
