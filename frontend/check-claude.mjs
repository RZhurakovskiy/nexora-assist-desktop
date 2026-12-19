import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  ignoreDefaultArgs: ["--hide-scrollbars"],
});
function fixtures(lang) {
  const ru = lang === "ru";
  localStorage.setItem("nexora.language", lang);
  const profiles = [
    { id: "local-test", name: ru ? "Работа" : "Work" },
    { id: "personal", name: ru ? "Личный" : "Personal" },
  ];
  const blank = {
    remaining: null,
    size: 0,
    spent: 52100,
    updated: 0,
    verified: false,
  };
  const base = {
    address: "https://gateway.example.com",
    model: "claude-sonnet-5-5",
    bearer: true,
    rates: { "claude-sonnet-5-5": 2 },
    protocol: "openai",
    settings: { "claude-sonnet-5-5": { effort: "high", max: 2048 } },
    sources: { "claude-sonnet-5-5": "manual" },
    models: [
      {
        id: "claude-sonnet-5-5",
        kind: "text",
        efforts: ["low", "medium", "high"],
        length: true,
        tools: true,
        vision: true,
        fast: true,
        temperature: true,
        token_multiplier: 2,
      },
      {
        id: "claude-haiku-4-5",
        kind: "text",
        tools: true,
        token_multiplier: 0.9,
      },
      { id: "gemini-3.1-pro", kind: "text", tools: true, token_multiplier: 2 },
      { id: "gpt-5", kind: "text", tools: true, token_multiplier: 1.5 },
      { id: "deepseek-v4", kind: "text", token_multiplier: 0.8 },
      { id: "image-studio", kind: "image", sizes: ["1024x1024"] },
      { id: "video-studio", kind: "video", seconds: ["4", "8"] },
    ],
  };
  const claude = [
    {
      ...base,
      id: "claude-1",
      name: ru ? "Разработка" : "Development",
      usage: {
        size: 25000000,
        remaining: 21250000,
        spent: 1875000,
        charged: 3750000,
        byModel: { "claude-sonnet-5-5": 1875000 },
        estimated: true,
        verified: false,
        updated: Math.floor(Date.now() / 1000),
      },
    },
    {
      ...base,
      id: "claude-2",
      name: ru ? "Редакция" : "Editorial",
      usage: blank,
    },
  ];
  const chat = ru
    ? [
        "С чего начать проверку новой формы входа?",
        "Сначала проверьте три сценария, которые чаще всего мешают входу.",
        "Составь короткий чек-лист для тестировщика.",
        "**Проверка формы входа**\n\n1. **Верные данные.** Пользователь попадает в свой профиль.\n2. **Неверный пароль.** Видна подсказка, почта остаётся в поле.\n3. **Сбой сети.** После восстановления связи можно повторить вход.\n\nЗатем проверьте переход между полями с клавиатуры.",
      ]
    : [
        "How should I test the new sign-in form?",
        "Start with the three cases most likely to prevent sign-in.",
        "Make a short checklist for the tester.",
        "**Sign-in checklist**\n\n1. **Valid credentials.** The user reaches their own profile.\n2. **Wrong password.** Show a hint and keep the email.\n3. **Network failure.** Allow another attempt once the connection returns.\n\nThen test keyboard navigation.",
      ];
  const messages = chat.map((text, i) => ({
    text,
    id: "msg" + i,
    role: i % 2 ? "assistant" : "user",
    attachments: [],
  }));
  const subscribers = new Set();
  Object.assign(window.runtime, {
    WindowIsMaximised: async () => false,
    BrowserOpenURL: (url) => (window.opened = url),
    Quit() {},
    EventsOn: (_, fn) => {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  });
  const emit = (req, kind, seq, text) =>
    subscribers.forEach((fn) => fn({ ...req, kind, seq, text }));
  const limits = (id) => ({
    primary: {
      usedPercent: id === "personal" ? 58 : 21,
      windowDurationMins: 300,
    },
    secondary: {
      usedPercent: id === "personal" ? 40 : 12,
      windowDurationMins: 10080,
    },
  });
  Object.assign(window.go.codex.Accounts, {
    List: async () => profiles,
    Limits: async (id) => {
      if (id.startsWith("claude")) throw Error("wrong provider");
      return limits(id);
    },
    Connect: async (id) => ({
      profileId: id,
      model: "GPT-5",
      limits: limits(id),
      messages: [
        {
          id: "prompt",
          role: "user",
          text: ru
            ? "Помоги спланировать запуск проекта."
            : "Help me plan the project launch.",
          attachments: [],
        },
        {
          id: "reply",
          role: "assistant",
          text: ru
            ? "Когда вы хотите запустить проект и кто будет участвовать в подготовке?"
            : "When do you want to launch, and who will help prepare?",
          attachments: [],
        },
      ],
    }),
    Mode: async (owner, _, project) => ({
      profileId: owner,
      model: "GPT-5",
      messages: project
        ? [
            {
              role: "user",
              id: "start",
              text: ru
                ? "Проверь, как форма входа обрабатывает ошибки сети."
                : "Check the login form’s network error handling.",
              attachments: [],
            },
            {
              role: "assistant",
              id: "answer",
              text: ru
                ? "В \u0060LoginForm.tsx\u0060 уже есть обработка неверного пароля. При обрыве связи форма очищает поле почты. Лучше сохранить введённый адрес и показать кнопку **Повторить**."
                : "\u0060LoginForm.tsx\u0060 handles invalid passwords. A network error currently clears the email field. Keep the entered address and show a **Retry** button.",
              attachments: [],
            },
          ]
        : [],
      project,
      folder: project ? "C:/Projects/web-client" : undefined,
      skills: [],
    }),
    Integrations: async () => [],
    PickDocument: async () => null,
    Start: async () => {
      window.wrong = true;
    },
  });
  window.go.updates = {
    Service: {
      Status: async () =>
        window.updatesShown
          ? {
              version: "0.1.0",
              engine: "0.177.4",
              candidate: "0.178.0",
              appUpdate: "0.2.0",
              appAvailable: true,
              checked: Math.floor(Date.now() / 1000),
              auto: true,
            }
          : { version: "0.1.0", engine: "0.177.4", auto: true },
    },
  };
  window.go.main = {
    ...window.go.main,
    ChatFiles: {
      Save: async (format, bytes) => {
        window.savedMedia = { format, bytes };
        return true;
      },
    },
  };
  window.go.claude = {
    Service: {
      List: async () => structuredClone(claude),
      Select: async (id, _, model) => {
        claude.find((c) => c.id === id).selected = model;
      },
      Discover: async (f) => {
        if (f.key === "old-only") {
          return new Promise((resolve) => {
            window.staleCatalog = () =>
              resolve({ models: [{ id: "stale-model", kind: "text" }] });
          });
        }
        return { models: base.models };
      },
      Pending: async () => "",
      Media: async (owner, file) =>
        owner === "claude-1" ? window.previews[file] : "",
      Logout: async (id) => {
        window.loggedOut = id;
      },
      Read: async (id, _, local) => ({
        local,
        profileId: id,
        model: base.model,
        messages:
          id === "claude-1"
            ? messages
            : Array.from({ length: 60 }, (_, i) => ({
                ...messages[0],
                id: String(i),
                text: "Line " + i,
              })),
        conversationId: id + "-chat",
        nextCursor: "",
      }),
      Start: async (id, req) => {
        if (req.media) {
          const result = (status) =>
            JSON.stringify({
              owner: id,
              id: req.media,
              kind: req.media,
              status,
            });
          emit(req, "generation", 1, result("running"));
          emit(req, "generation", 2, result("ready"));
          emit(req, "completed", 3, "");
          return;
        }
        if (req.profileId !== id || id !== "claude-1" || req.text !== "test")
          window.wrong = true;
        emit(req, "delta", 1, "Partial");
        window.finish = () => {
          claude[0].usage.spent += 10;
          emit(req, "delta", 2, " reply");
          emit(req, "completed", 3, "");
        };
      },
      Check: async (f) => {
        if (f.id !== "claude-1") return blank;
        const usage = claude[0].usage;
        usage.verified = true;
        usage.estimated = false;
        usage.updated = Math.floor(Date.now() / 1000);
        return structuredClone(usage);
      },
      Adjust: async (id, arg) => {
        window.adjusted = arg;
        return claude.find((p) => p.id === id);
      },
      Save: async (f) => {
        if (f.key !== "sample-only") throw Error("key");
        const p = {
          ...base,
          id: "claude-3",
          name: f.name || "Claude",
          usage: { ...blank, spent: 0 },
        };
        claude.push(p);
        return p;
      },
    },
  };
}
try {
  for (const lang of ["ru", "en"])
    for (const colorScheme of ["dark", "light"]) {
      const p = await browser.newPage({
        viewport: { width: 1180, height: 850 },
        locale: lang,
        colorScheme,
      });
      p.setDefaultTimeout(4500);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.addInitScript({
        content:
          "(" +
          testProfile.toString() +
          ")();(" +
          fixtures.toString() +
          ")('" +
          lang +
          "')",
      });
      await p.goto(app.resolvedUrls.local[0]);
      const cards = p.locator("#sidebar .profile-select");
      const input = p.locator(".composer textarea");
      const button = (name) => p.getByRole("button", { name, exact: true });
      const ru = lang === "ru";
      const shot = async (name) => {
        if (!process.env.CLAUDE_SHOTS) return;
        await p.mouse.move(1150, 600);
        await p.waitForTimeout(300);
        await p.screenshot({
          path:
            process.env.CLAUDE_SHOTS +
            "/stage11-" +
            name +
            "-" +
            lang +
            "-" +
            colorScheme +
            ".png",
        });
      };
      await input.waitFor();
      await cards.nth(1).getByText("58%").waitFor();
      assert.equal(await cards.count(), 4);
      await shot("chatgpt");
      await button("Nexora Code").click();
      await p
        .locator(".mode-switch button[aria-pressed=true]")
        .filter({ hasText: "Nexora Code" })
        .waitFor();
      assert.equal(await p.locator(".header-provider").count(), 0);
      await p
        .locator('input[type="file"]')
        .setInputFiles({
          name: "LoginForm.test.ts",
          mimeType: "text/plain",
          buffer: Buffer.from("test('login', () => {})"),
        });
      await p.locator("footer .file-chip").waitFor();
      await input.fill(
        ru
          ? "Добавь тест на повторный вход после сбоя сети."
          : "Add a test for retrying after a network error.",
      );
      await shot("project");
      await button(ru ? "Чат" : "Chat").click();
      assert.equal(await p.locator("footer .file-chip").count(), 0);
      await input.fill("GPT draft");
      await cards.nth(2).click();
      assert.equal(await p.locator("header .provider").count(), 0);
      const provider = cards.nth(2).locator(".provider");
      await provider.getByText("Claude").waitFor();
      const sidebar = button(ru ? "Боковая панель" : "Sidebar");
      await sidebar.click();
      await p.locator("header .provider").getByText("Claude").waitFor();
      await sidebar.click();
      assert.equal(await p.locator("header .provider").count(), 0);
      await p.locator(".claude-model").waitFor();
      assert.equal(await input.inputValue(), "");
      assert.match(await cards.nth(2).innerText(), /15%/);
      assert.match(await cards.nth(2).innerText(), /Оценка|Estimate/);
      assert.equal(await cards.nth(3).locator(".balance-bar").count(), 0);
      assert(await button("Nexora Code").isEnabled());
      await p.locator('input[type="file"]').setInputFiles({
        name: ru ? "Сценарии входа.md" : "Sign-in checklist.md",
        mimeType: "text/markdown",
        buffer: Buffer.from(
          ru
            ? "# Проверка формы входа\nПроверить поля и сетевые ошибки."
            : "# Sign-in checklist\nCheck inputs and network errors.",
        ),
      });
      const chip = p.locator("footer .file-chip");
      await chip.waitFor();
      await shot("claude");
      await chip.click();
      await p
        .locator(".file-view pre")
        .getByText(/Sign-in checklist|Проверка формы входа/)
        .waitFor();
      await p.keyboard.press("Escape");
      await p.locator("footer .remove-image").click();
      assert.equal(await chip.count(), 0);
      await p.locator(".claude-model").click();
      await p.locator(".model-scroll").waitFor();
      await shot("models");
      await p.getByText("gemini-3.1-pro", { exact: true }).click();
      await provider.getByText("Gemini").waitFor();
      for (const [model, family] of [
        ["gpt-5", "GPT"],
        ["Claude Sonnet 5.5", "Claude"],
      ]) {
        await p.locator(".claude-model").click();
        await p.getByText(model, { exact: true }).click();
        await provider.getByText(family).waitFor();
      }
      await p.locator(".api-controls button").nth(1).click();
      await shot("options");
      await p.keyboard.press("Escape");
      await button("Nexora Code").click();
      assert.equal(await p.locator("header .provider").count(), 0);
      await shot("code");
      await button(ru ? "Чат" : "Chat").click();
      await button(ru ? "Расход токенов" : "Token usage").click();
      const dialog = p.getByRole("dialog");
      const fields = dialog.locator("input");
      await shot("usage");
      await fields.last().fill("1.3");
      await dialog.locator('[type="submit"]').click();
      assert.equal(await p.evaluate(() => window.adjusted.rate), 1.3);
      await button(ru ? "Обновить баланс" : "Refresh balance").click();
      await cards
        .nth(2)
        .getByText(/По данным API|From API/)
        .waitFor();
      await p.locator(".balance-feedback").click();
      await shot("balance");
      await p
        .locator("#sidebar button")
        .filter({ hasText: ru ? "Настройки" : "Settings" })
        .last()
        .click();
      const developer = p.locator("a.developer");
      await developer.locator("..").locator("summary").click();
      await developer.focus();
      await p.keyboard.press("Enter");
      assert.equal(
        await p.evaluate(() => window.opened),
        "https://github.com/RZhurakovskiy",
      );
      await p.evaluate(() => (window.updatesShown = true));
      await button(ru ? "Обновления" : "Updates").click();
      await shot("updates");
      await p.evaluate(() => (window.updatesShown = false));

      await p.locator(".settings-back").click();

      const height = () => cards.nth(2).evaluate((el) => el.offsetHeight);
      const before = await height();
      await input.fill("test");
      await input.press("Enter");
      await p.waitForFunction(() => window.finish !== undefined);
      assert.equal(await height(), before);
      await input.fill("Claude draft");
      await cards.nth(0).click();
      assert.equal(await input.inputValue(), "GPT draft");
      await p.evaluate(() => window.finish());
      await cards
        .nth(2)
        .getByText(ru ? "Новый ответ" : "New reply")
        .waitFor();
      assert.equal(await height(), before);
      await cards.nth(3).click();
      assert.equal(await input.inputValue(), "");
      const viewport = p.locator("main section.overflow-auto");
      await viewport.evaluate((el) => (el.scrollTop = 312));
      await p.waitForTimeout(100);
      await cards.nth(2).click();
      assert.equal(await input.inputValue(), "Claude draft");
      await p.getByText("Partial reply", { exact: true }).waitFor();
      await cards.nth(3).click();
      assert(
        Math.abs((await viewport.evaluate((el) => el.scrollTop)) - 312) < 2,
      );
      await cards.nth(2).click();
      assert(!(await p.evaluate(() => window.wrong)));
      if (ru && colorScheme === "dark") {
        await p.evaluate(async () => {
          const canvas = document.createElement("canvas");
          canvas.width = 96;
          canvas.height = 64;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#895ae4";
          ctx.fillRect(0, 0, 96, 64);
          // Однотонный WebM, 64x48, три кадра VP8. Тест не зависит от кодировщика Chrome.
          window.previews = {
            image: canvas.toDataURL(),
            video:
              "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAIEEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggEiTbuMU6uEHFO7a1OsggHu7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECPQAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhBPeQ1XgkLCBQLqBMJqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMS4wMDAwMDAwMDAAH0O2dfLngQCjvYEAAIAQAwCdASpAADAAAEcIhYWIhYSIAgICdaoCBuZA/fQmzy4A/uy9j/7DP/9hn/+wz/+wz/87WwxBPACjloEBTQDRAQAFEKwAGAAYWC/0AAiMAACjloECmwDRAQAFEKwAGAAYWC/0AAiMAAAcU7trkbuPs4EAt4r3gQHxggF38IED",
          };
        });
        for (const [kind, idx, ext] of [
          ["image", 1, "png"],
          ["video", 2, "webm"],
        ]) {
          await p.locator(".claude-model").click();
          await p.locator(".model-kinds button").nth(idx).click();
          await p.locator(".model-scroll button").first().click();
          await input.fill("preview");
          await input.press("Enter");
          await p.waitForFunction(
            (kind) =>
              kind === "image"
                ? !!document.querySelector(".generation img")?.naturalWidth
                : !!document.querySelector(".generation video")?.videoWidth,
            kind,
          );
          await p.locator(".generation footer button").last().click();
          assert(
            await p.evaluate(
              ([kind, ext]) =>
                window.savedMedia?.format === ext &&
                window.previews[kind].split(",")[1] === window.savedMedia.bytes,
              [kind, ext],
            ),
          );
        }
        console.log("API image and video previews and save payloads OK");
      }
      await p.reload();
      await p.locator(".claude-model").waitFor();
      await button(ru ? "Добавить профиль" : "Add profile").click();
      await dialog
        .getByRole("button", { name: ru ? "API-ключ" : "API key" })
        .click();
      await fields.nth(0).fill(ru ? "Рабочий API" : "Work API");
      await dialog.locator("select").first().selectOption("openai");
      await fields.nth(1).fill("https://gateway.example.com");
      await fields.nth(2).fill("old-only");
      await p.waitForFunction(() => !!window.staleCatalog);
      await fields.nth(2).fill("sample-only");
      await dialog.locator(".model-scroll").waitFor();
      await p.evaluate(() => window.staleCatalog());
      await p.waitForTimeout(100);
      assert.equal(await dialog.getByText("stale-model").count(), 0);
      await dialog.getByText("Claude Sonnet 5.5", { exact: true }).click();
      await dialog.locator(".probe").click();
      await dialog
        .getByText(ru ? "Подключение проверено" : "Connection verified")
        .waitFor();
      await dialog.evaluate((el) => (el.scrollTop = 0));
      await shot("add");
      await fields.nth(1).fill("https://example.invalid");
      assert.equal(await fields.nth(2).inputValue(), "");
      await fields.nth(2).fill("sample-only");
      await dialog.locator(".model-scroll").waitFor();
      await dialog.locator('[type="submit"]').click();
      await cards.nth(4).waitFor();
      assert.equal(await cards.nth(4).getAttribute("aria-pressed"), "true");
      await p.setViewportSize({ width: 840, height: 540 });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(errors, []);
      console.log(lang, colorScheme, "OK");
      await p.close();
    }
  const first = await browser.newPage();
  first.setDefaultTimeout(5000);
  await first.addInitScript({
    content:
      "(" +
      testProfile.toString() +
      ")();(" +
      fixtures.toString() +
      ")('ru');" +
      `window.go.profiles.Startup.Active = async () => "";
      window.go.codex.Accounts.List = async () => [{ id: "empty", name: "" }];
      window.go.codex.Accounts.Connect = async () => { window.unexpected = true; };
      window.go.claude.Service.List = async () => [];`,
  });
  await first.goto(app.resolvedUrls.local[0]);
  await first.getByText("Подключить API-ключ").click();
  await first.locator(".secret-entry input").fill("sample-only");
  await first.locator(".model-scroll").waitFor();
  await first.locator('.provider-panel [type="submit"]').click();
  await first.locator(".claude-model").waitFor();
  assert.equal(await first.locator("#sidebar .profile-select").count(), 1);
  assert(!(await first.evaluate(() => window.unexpected)));
  await first.getByRole("button", { name: "Выйти из профиля" }).click();
  await first.getByRole("button", { name: "Отмена", exact: true }).click();
  assert(!(await first.evaluate(() => window.loggedOut)));
  await first.getByRole("button", { name: "Выйти из профиля" }).click();
  await first
    .getByRole("dialog")
    .getByRole("button", { name: "Выйти", exact: true })
    .click();
  await first.getByText("Подключить API-ключ").waitFor();
  assert.equal(await first.evaluate(() => window.loggedOut), "claude-3");
  await first.close();
  console.log("First Claude profile without ChatGPT OK");
} finally {
  await browser.close();
  await app.close();
}
