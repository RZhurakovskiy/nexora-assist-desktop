// При работающем Vite. Все профили и события тестовые.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage({ locale: "ru-RU", viewport: { width: 1110, height: 740 } });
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
        ClipboardSetText: async (text) => {
          window.copiedMessage = text;
          return true;
        },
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
            PickDocument: async () => ({
              id: "picked",
              name: "Заметки.txt",
              path: "Desktop/Заметки.txt",
            }),
            ReadDocument: async (owner, id) => {
              if (owner !== "p") throw Error("wrong profile");
              if (id === "picked") return "Свой документ";
              if (id !== "lesson") throw Error("wrong file");
              return "# Учим Rust\n\nПлан занятий от первых шагов до самостоятельного проекта.\n\n## Основы языка\n\n- [x] Создать проект и запустить его через \x60cargo run\x60\n- [ ] Объяснить изменение переменной и затенение\n\n## Практическое задание\n\nКакое значение появится в консоли?\n\n\x60\x60\x60rust\nfn main() {\n    let mut x = 10;\n    x += 5;\n    println!(\"{x}\");\n}\n\x60\x60\x60\n\n![](https://example.invalid/a.png)\n\n<img onerror='alert(1)' src='bad'>";
            },
            OpenDocumentWith: async (owner, id) => {
              window.externalDoc = { owner, id };
            },
            AddProfile: () =>
              new Promise((_, reject) => {
                window.failAddProfile = reject;
              }),
            CancelAddProfile: async () =>
              window.failAddProfile("context canceled"),
            List: async () => [
              {
                id: "p",
                name: localStorage.getItem("test-name-p") || "Работа",
              },
              { id: "q", name: "Личный" },
            ],
            RenameProfile: async (id, name) =>
              localStorage.setItem("test-name-" + id, name),
            SetFullAccess: async (id, enabled) =>
              localStorage.setItem("test-access-" + id, String(enabled)),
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
                fullAccess:
                  localStorage.getItem("test-access-" + id) === "true",
                model: "test",
                project: true,
                folder: "profile/projects",
                defaultFolder: true,
                messages: [],
                limits: quota(id === "p" ? 15 : 78),
              };
            },
            Mode: async (id, local, project) => ({
              profileId: id,
              project,
              model: "test",
              messages: [],
            }),
            ChangeOpenThread: async (owner, id, action, confirmed) => {
              window.changed = { owner, id, action, confirmed };
              return [id];
            },
            Limits: async (id) => quota(id === "p" ? 30 : 90),
            Start: async (id, r) => {
              window.request = r;
              let seq = 0;
              window.reply[id] = (kind, text = "", error) =>
                window.emit({ ...r, kind, text, error, seq: ++seq });
              window.reply[id + (r.project ? "-project" : "-chat")] =
                window.reply[id];
            },
            Steer: async (id, task, text) => {
              if (text === "Сбой") throw new Error("offline");
              window.extra = text;
            },
            Logout: async () => {},
            Decide: async (id) => window.reply[id]("approval"),
          },
        },
      };
    });
    await p.goto("http://127.0.0.1:5173/");
    const draft = p.getByLabel("Сообщение", { exact: true }),
      cards = p.locator("#sidebar .profile-cards .profile-select"),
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
    if (process.env.NEXORA_CODE_PREVIEW) {
      await p.evaluate(() => window.release());
      await second.getByText("22%").waitFor();
      const tab = p.getByRole("button", { name: "Nexora Code", exact: true });
      assert.equal(await tab.getAttribute("aria-pressed"), "true");
      await draft.fill("Проверь, как работает поиск по проекту");
      await draft.press("Enter");
      await p.waitForFunction(() => window.reply.p);
      await reply(
        "p",
        "delta",
        "Запустил тесты поиска. Проверяю совпадения в названиях файлов и в тексте.",
      );
      await reply("p", "action", "Команда · npm test");
      await reply("p", "activity", "Анализирую результат");
      const row = p.locator(".actions summary");
      await row.waitFor();
      await p
        .getByText(
          "Запустил тесты поиска. Проверяю совпадения в названиях файлов и в тексте.",
          { exact: true },
        )
        .waitFor();
      await p.screenshot({ path: process.env.NEXORA_CODE_PREVIEW });
      for (const width of [1110, 840]) {
        await p.setViewportSize({ width, height: 740 });
        const centers = await row.evaluate((el) =>
          [
            ...el.querySelectorAll(
              ".pulse,[role=status],.elapsed,.action-count,.action-count svg",
            ),
          ].map((node) => {
            const box = node.getBoundingClientRect();
            return box.y + box.height / 2;
          }),
        );
        assert.equal(centers.length, 6);
        assert(
          Math.max(...centers) - Math.min(...centers) < 1,
          "Строка активности смещена при ширине " + width,
        );
        assert(
          await tab.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              el.closest("header").scrollWidth <=
                el.closest("header").clientWidth,
          ),
        );
      }
      await row.click();
      await p.locator(".actions pre").waitFor();
      assert.deepEqual(errors, []);
      return;
    }
    if (process.env.NEXORA_GENERATION_PREVIEW) {
      await p.setViewportSize({ width: 1110, height: 840 });
      await p.evaluate(() => window.release());
      await second.getByText("22%").waitFor();
      await p.getByRole("button", { name: "Создать изображение" }).click();
      await draft.fill("Покажи закат в горах в стиле минималистичного постера");
      const shot = async (name) =>
        p.screenshot({
          path: "screenshots/nexora-generation-" + name + ".png",
        });
      await shot("mode");
      await draft.press("Enter");
      await p.waitForFunction(() => window.request?.generateImage === true);
      const generation = (status, url) =>
        reply("p", "generation", JSON.stringify({ id: "art", status, url }));
      await generation("running");
      await p.getByText("Играть", { exact: true }).waitFor();
      const invitation = p.getByText(
        "Пока создаётся изображение, можно поиграть",
        { exact: true },
      );
      await invitation.waitFor();
      await shot("wait");
      await p.setViewportSize({ width: 840, height: 540 });
      assert(
        await p
          .locator(".star-menu")
          .evaluate(
            (el) =>
              el.scrollHeight <= el.clientHeight &&
              el.scrollWidth <= el.clientWidth,
          ),
      );
      await p.setViewportSize({ width: 1110, height: 840 });
      await click("Играть");
      await invitation.waitFor({ state: "hidden" });
      await p.waitForFunction(() =>
        document.querySelector(".star-score")?.textContent.includes("1"),
      );
      await p.keyboard.down("ArrowLeft");
      await p.waitForTimeout(280);
      await p.keyboard.up("ArrowLeft");
      await shot("play");
      await p.keyboard.press("Escape");
      await click("Продолжить");
      // Контрольное изображение для теста перехода от игры к результату.
      const url = await p.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 600;
        const c = canvas.getContext("2d");
        const sky = c.createLinearGradient(0, 0, 0, 600);
        for (const [at, color] of [
          [0, "#533b91"],
          [0.45, "#fa8179"],
          [0.7, "#ffcf84"],
          [1, "#e89490"],
        ])
          sky.addColorStop(at, color);
        c.fillStyle = sky;
        c.fillRect(0, 0, 1280, 600);
        c.fillStyle = "#fff0b0";
        c.beginPath();
        c.arc(735, 260, 134, 0, Math.PI * 2);
        c.fill();
        for (const [j, color] of [
          "#b45b80",
          "#823f75",
          "#532f62",
          "#241f47",
          "#151631",
        ].entries()) {
          c.fillStyle = color;
          c.beginPath();
          c.moveTo(0, 600);
          for (let i = 0; i < 42; i++)
            c.lineTo(
              i * 32,
              350 +
                j * 62 -
                Math.abs(22 - i) * 10 +
                Math.sin(i * 0.68 + j * 2) * 33 +
                Math.cos(i * 13.97) * 13,
            );
          c.lineTo(1280, 600);
          c.fill();
        }
        return canvas.toDataURL();
      });
      await generation("ready", url);
      await reply("p", "completed");
      await p.getByText("Изображение готово").waitFor();
      assert.equal(await p.locator(".starfield").count(), 0);
      await p.locator(".generation img").evaluate((img) => img.decode());
      await shot("ready");
      await click("Скачать");
      assert.equal(
        await p.evaluate(() => window.saved.text),
        url.split(",")[1],
      );
      await p.locator(".generation .image-preview").click();
      await p.getByLabel("Закрыть просмотр").click();
      assert.deepEqual(errors, []);
      return;
    }
    if (process.env.NEXORA_FOLLOWUP_PREVIEW) {
      const request = "Проверь, как работает поиск по проекту";
      const before =
        "Проверил поиск по названию файла. Сейчас проверяю совпадения в тексте.";
      const extra = "Проверь ещё поиск на русском";
      const after =
        "Добавил проверку для кириллицы. По запросу «отчёт» нашлись оба файла.";
      await draft.fill(request);
      await draft.press("Enter");
      await p.waitForFunction(() => window.reply.p);
      await reply("p", "delta", before);
      await p.getByText(before, { exact: true }).waitFor();
      await draft.fill(extra);
      await draft.press("Enter");
      await p.getByText("Дополнение принято", { exact: true }).waitFor();
      await reply("p", "delta", "\n\n" + after);
      await p.getByText(after, { exact: true }).waitFor();
      const messages = p.locator("main [data-message] p");
      assert.deepEqual((await messages.allTextContents()).slice(-4), [
        request,
        before,
        extra,
        after,
      ]);
      await p.screenshot({ path: process.env.NEXORA_FOLLOWUP_PREVIEW });
      await reply("p", "completed");
      await p
        .getByText(/Время выполнения/)
        .last()
        .waitFor();
      assert.deepEqual((await messages.allTextContents()).slice(-4), [
        request,
        before,
        extra,
        after,
      ]);
      assert.deepEqual(errors, []);
      return;
    }
    await draft.fill("Проверка обновления");
    await click("Обновить сессию");
    await p.getByText("Обновляем сессию…").waitFor();
    await p.evaluate(() => window.finishRefresh());
    await p.getByText("Сессия обновлена").waitFor();
    assert.equal(await draft.inputValue(), "Проверка обновления");
    const accountAlert = p.locator(".account [role=alert]");
    await click("Добавить профиль");
    await p.getByText("Войдите в другой аккаунт ChatGPT в браузере.").waitFor();
    await p.evaluate(() => window.failAddProfile(new Error("Ошибка входа")));
    await accountAlert.getByText("Ошибка входа").waitFor();
    await click("Добавить профиль");
    await click("Отменить");
    await p.getByText("Добавить профиль", { exact: true }).waitFor();
    assert.equal(await accountAlert.count(), 0);
    assert.equal(await cards.count(), 2);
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
    await draft.fill("Сбой");
    await draft.press("Enter");
    await p.getByText(/Приём дополнения не подтверждён/).waitFor();
    assert.equal(await draft.inputValue(), "Сбой");
    assert.equal(await p.locator(".addition-receipt").count(), 0);
    await draft.fill("Добавь примеры");
    await draft.press("Enter");
    await p.getByText("Дополнение принято", { exact: true }).waitFor();
    await draft.fill("Ещё");
    await p.getByLabel("Дополнить текущую задачу").click();
    await p.waitForFunction(() => window.extra === "Ещё");
    await p.locator(".user").getByText("Ещё").waitFor();
    const receipt = p.locator(".addition-receipt");
    await p.getByText("Все дополнения приняты · 2").waitFor();
    assert.equal(await receipt.count(), 1);
    if (process.env.NEXORA_RECEIPT) {
      const b = await receipt.boundingBox();
      await p.screenshot({
        path: "screenshots/nexora-receipt-1a92.png",
        clip: {
          x: Math.floor(b.x + b.width) - 305,
          y: Math.floor(b.y) - 209,
          width: 335,
          height: 248,
        },
      });
    }
    const mode = async (label) =>
      p.locator(".mode-switch").getByText(label, { exact: true }).click();
    await mode("Чат");
    await p.locator(".background-answer").waitFor();
    await draft.fill("Задача в чате");
    await draft.press("Enter");
    await p.waitForFunction(() => window.reply["p-chat"]);
    await reply("p-chat", "delta", "Параллельный ответ");
    await p.getByText("Параллельный ответ", { exact: true }).waitFor();
    await draft.fill("План");
    await mode("Nexora Code");
    await p.locator(".user").getByText("Ещё").waitFor();
    assert.equal(await p.getByText("Параллельный ответ").count(), 0);
    await reply("p-chat", "completed");
    await p.evaluate(() => (window.reply.p = window.reply["p-project"]));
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
    assert.equal(await p.locator(".quota-notice").count(), 0);
    await reply("p", "delta", "Исправил цвет кнопки.");
    await reply(
      "p",
      "action",
      "src/button.css\n@@ -3,1 +3,1 @@\n-color: red;\n+color: blue;",
    );
    const summary = p.locator(".change-heading");
    await summary.waitFor();
    assert.equal(await p.locator(".patch").count(), 1);
    await p.locator(".patch summary").click();
    await p.locator(".patch-scroll .plus").last().waitFor();
    await summary.click();
    await p.locator(".patch").waitFor({ state: "detached" });
    await summary.click();
    await p.locator(".patch summary").click();
    await p.locator(".patch-scroll .plus").last().waitFor();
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
    await reply(
      "p",
      "action",
      "large.txt\n@@ -0,0 +1,800 @@\n" + "+example\n".repeat(800),
    );
    const large = p.locator(".patch").filter({ hasText: "large.txt" });
    await large.waitFor();
    await large.locator("summary").click();
    const rows = large.locator("code > span");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 400);
    await large.getByText(/^Показать ещё/).click();
    assert.equal(await rows.count(), 800);
    await large.getByText(/^Показать ещё/).click();
    assert.equal(await rows.count(), 801);
    assert.equal(
      await large.locator(".plus i:nth-child(2)").last().innerText(),
      "800",
    );
    await large.locator("summary").click();
    await large.locator("code").waitFor({ state: "detached" });
    await reply("p", "completed");
    await p.getByText(/Время выполнения/).waitFor();
    const word = p.locator(".user p").filter({ hasText: "Добавь примеры" });
    await word.scrollIntoViewIfNeeded();
    const point = await word.evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild, "Добавь ".length);
      range.setEnd(el.firstChild, el.textContent.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return {
        position: { x: x - box.x + width / 2, y: y - box.y + height / 2 },
        highlight: getComputedStyle(el, "::selection").backgroundColor,
        bubble: getComputedStyle(el.closest(".user")).backgroundColor,
      };
    });
    assert.notEqual(point.highlight, point.bubble);
    await word.dblclick({ position: point.position });
    await p.evaluate(() =>
      document.addEventListener(
        "copy",
        (event) => {
          window.copiedWord = getSelection().toString();
          event.preventDefault();
        },
        { once: true },
      ),
    );
    await p.keyboard.press("Control+c");
    assert.equal(await p.evaluate(() => window.copiedWord), "примеры");
    const message = p.locator("[data-message]").filter({ has: word });
    await message.getByRole("button", { name: "Копировать сообщение" }).click();
    await message.getByRole("button", { name: "Скопировано" }).waitFor();
    assert.equal(
      await p.evaluate(() => window.copiedMessage),
      "Добавь примеры",
    );
    await p.getByRole("button", { name: "Копировать ответ" }).click();
    assert.equal(
      await p.evaluate(() => window.copiedMessage),
      "Исправил цвет кнопки.",
    );
    await p.evaluate(() => {
      window.runtime.ClipboardSetText = async () => false;
    });
    await message.locator(".message-copy").click();
    await message.getByText("Не удалось скопировать").waitFor();
    await p.evaluate(() => {
      delete window.runtime.ClipboardSetText;
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.browserCopy = text;
          },
        },
      });
    });
    await message.locator(".message-copy").press("Enter");
    await message.getByRole("button", { name: "Скопировано" }).waitFor();
    assert.equal(await p.evaluate(() => window.browserCopy), "Добавь примеры");
    assert.equal(await message.getByRole("alert").count(), 0);
    await first.getByText("70%").waitFor();
    await p.locator(".user").getByText("Ещё").waitFor();
    await mode("Чат");
    await p.waitForFunction(
      () => document.querySelector("textarea").value === "План",
    );
    await draft.press("Enter");
    await p.waitForFunction(() => window.request.project === false);
    await mode("Nexora Code");
    await draft.fill("Вторая задача в Nexora Code");
    await draft.press("Enter");
    await p.waitForFunction(() => window.request.project === true);
    await reply("p-project", "delta", "Вторая правка");
    await p.locator(".background-answer").click();
    await reply("p-chat", "delta", "Фоновый ответ");
    await reply(
      "p-chat",
      "document",
      JSON.stringify({
        id: "lesson",
        name: "Rust-Junior.md",
        path: "Desktop/Rust-Junior.md",
      }),
    );
    await reply("p-chat", "completed");
    await p.getByText("Фоновый ответ", { exact: true }).waitFor();
    await p.locator(".background-answer").click();
    await reply("p-project", "completed");
    await p.getByText("Вторая правка", { exact: true }).waitFor();
    await p.locator(".background-answer").waitFor({ state: "hidden" });
    await mode("Чат");
    await p.getByText("Фоновый ответ", { exact: true }).waitFor();
    await p.locator(".document-card").click();
    const reader = p.locator(".document-reader");
    await reader.getByRole("heading", { name: "Учим Rust" }).waitFor();
    assert.equal(await reader.locator("input:checked").count(), 1);
    assert.equal(await reader.locator("img").count(), 0);
    assert.equal(await reader.locator("pre code").count(), 1);
    await reader.getByText("Исходный текст").click();
    assert.match(
      await reader.locator(".document-source").innerText(),
      /^# Учим Rust/,
    );
    await reader.getByLabel("Копировать путь").click();
    assert.equal(
      await p.evaluate(() => window.browserCopy),
      "Desktop/Rust-Junior.md",
    );
    await reader.getByText("Просмотр").click();
    if (process.env.NEXORA_DOCUMENT_PREVIEW)
      await p.screenshot({ path: process.env.NEXORA_DOCUMENT_PREVIEW });
    await reader.getByLabel("Открыть с помощью…").click();
    assert.deepEqual(await p.evaluate(() => window.externalDoc), {
      owner: "p",
      id: "lesson",
    });
    await p.keyboard.press("Escape");
    await reader.waitFor({ state: "detached" });
    await p.getByLabel("Открыть Markdown или TXT").click();
    await reader.getByText("Свой документ").waitFor();
    await reader.getByLabel("Закрыть документ").click();
    await reader.waitFor({ state: "detached" });
    await p.locator(".thread-menu").first().click();
    const popup = p.locator(".thread-actions");
    await popup.waitFor();
    const box = await popup.boundingBox();
    const anchor = await p.locator(".thread-menu").first().boundingBox();
    assert(Math.abs(box.y - anchor.y - anchor.height - 5) <= 1);
    assert(Math.abs(box.x + box.width - anchor.x - anchor.width) <= 1);
    assert.equal(await p.locator(".scrim:visible").count(), 0);
    if (process.env.NEXORA_MENU)
      await p.screenshot({
        path: "screenshots/nexora-popup-45c1.png",
        clip: { x: 0, y: Math.floor(anchor.y) - 44, width: 305, height: 210 },
      });
    await p.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    await p.locator(".thread-menu").first().click();
    await click("Удалить");
    assert.equal(await p.evaluate(() => window.changed), undefined);
    await click("Подтвердить удаление");
    await p.waitForFunction(
      () => window.changed?.action === "delete" && window.changed.confirmed,
    );
    await mode("Nexora Code");
    await p.locator(".thread-menu").first().click();
    await click("В архив");
    await p.waitForFunction(
      () => window.changed?.action === "archive" && !window.changed.confirmed,
    );

    await second.click();
    await p.getByText("Текст второго ответа").waitFor();
    const notice = p.locator(".quota-notice");
    await notice.getByText("Лимит исчерпан").waitFor();
    await notice.getByText(/5 часов · Сброс через/).waitFor();
    await notice.getByLabel("Обновить лимиты").click();
    await notice.getByText("Осталось 10% лимита").waitFor();
    if (process.env.NEXORA_LOW_PREVIEW)
      await p.screenshot({ path: process.env.NEXORA_LOW_PREVIEW });
    await p.getByLabel("Скрыть предупреждение").click();
    await notice.waitFor({ state: "hidden" });
    await p.evaluate(() =>
      window.emit({
        profileId: "q",
        kind: "limits",
        limits: { primary: { usedPercent: 100 } },
      }),
    );
    await notice.getByText("Лимит исчерпан").waitFor();
    if (process.env.NEXORA_LIMIT_PREVIEW)
      await p.screenshot({ path: process.env.NEXORA_LIMIT_PREVIEW });
    await p.keyboard.press("Control+b");
    await p.locator("#sidebar").waitFor({ state: "detached" });
    await notice.getByText("Лимит исчерпан").waitFor();
    await p.keyboard.press("Control+b");
    await p.locator("#sidebar").waitFor();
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
    await draft.fill("Покажи список тем для изучения JavaScript");
    await draft.press("Enter");
    await p.waitForFunction(() => window.request.text.startsWith("Покажи"));
    await reply(
      "q",
      "delta",
      Array.from({ length: 50 }, (_, i) => i + 1 + ". Тема занятия").join("\n"),
    );
    await reply("q", "completed");
    const viewport = p.locator("main section").first();
    await p.waitForFunction(
      () => document.querySelector("main section").scrollHeight > 1100,
    );
    await viewport.evaluate((el) => (el.scrollTop = 0));
    await click("К последним");
    await p.locator(".jump-latest").waitFor({ state: "hidden" });
    assert(
      await viewport.evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 48,
      ),
    );
    const scrollUp = async () => {
      await viewport.evaluate((el) => (el.scrollTop = 0));
      await p.locator(".jump-latest").waitFor();
    };
    const expectBottom = async () => {
      await p.locator(".jump-latest").waitFor({ state: "hidden" });
      await p.waitForFunction(() => {
        const el = document.querySelector("main section");
        return el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      });
    };
    await scrollUp();
    await draft.fill("Переходим к практике");
    await draft.press("Enter");
    await p.waitForFunction(
      () => window.request.text === "Переходим к практике",
    );
    await expectBottom();
    if (process.env.NEXORA_SCROLL_PREVIEW)
      await p.screenshot({ path: process.env.NEXORA_SCROLL_PREVIEW });
    await scrollUp();
    await reply("q", "delta", "Первые строки");
    await p
      .getByText("Первые строки", { exact: true })
      .waitFor({ state: "attached" });
    assert.equal(await viewport.evaluate((el) => el.scrollTop), 0);
    await draft.fill("Добавь задание");
    await draft.press("Enter");
    await p.waitForFunction(() => window.extra === "Добавь задание");
    await expectBottom();
    await reply("q", "completed");
    await p.locator(".addition-receipt").waitFor();
    await draft.fill("Проверка лимита");
    await draft.press("Enter");
    await p.waitForFunction(() => window.request.text === "Проверка лимита");
    await reply("q", "delta", "Начало ответа");
    await p.evaluate(() =>
      window.reply.q("failed", "", {
        code: "limit",
        message: "Лимит запросов исчерпан. Дождитесь его обновления.",
      }),
    );
    await p
      .locator(".limit-error")
      .getByText(/Лимит запросов исчерпан/)
      .waitFor();
    await p.getByText("Начало ответа", { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), "Проверка лимита");
    await expectBottom();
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
