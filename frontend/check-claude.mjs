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
    address: "https://api.anthropic.com",
    model: "claude-sonnet-5-5",
    bearer: false,
    rates: {},
  };
  const claude = [
    {
      ...base,
      id: "claude-1",
      name: ru ? "Разработка" : "Development",
      usage: {
        size: 25000000,
        remaining: 21250000,
        spent: 3750000,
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
    Integrations: async () => [],
    PickDocument: async () => null,
    Start: async () => {
      window.wrong = true;
    },
  });
  window.go.claude = {
    Service: {
      List: async () => structuredClone(claude),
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
      await cards.nth(1).getByText("42%").waitFor();
      assert.equal(await cards.count(), 4);
      await shot("chatgpt");
      await input.fill("GPT draft");
      await cards.nth(2).click();
      await p.locator("header .provider").getByText("Claude").waitFor();
      await p.locator(".claude-model").waitFor();
      assert.equal(await input.inputValue(), "");
      assert.match(await cards.nth(2).innerText(), /85%/);
      assert.match(await cards.nth(2).innerText(), /Оценка|Estimate/);
      assert.equal(await cards.nth(3).locator(".balance-bar").count(), 0);
      assert(await button("Nexora Code").isDisabled());
      await shot("claude");
      await button(ru ? "Расход токенов" : "Token usage").click();
      const dialog = p.getByRole("dialog");
      const fields = dialog.locator("input");
      await fields.last().fill("1.3");
      await shot("usage");
      await dialog.locator('[type="submit"]').click();
      assert.equal(await p.evaluate(() => window.adjusted.rate), 1.3);
      await button(ru ? "Обновить баланс" : "Refresh balance").click();
      await cards
        .nth(2)
        .getByText(/По данным API|From API/)
        .waitFor();
      await p.locator(".balance-feedback").click();
      await shot("balance");
      await input.fill("test");
      await input.press("Enter");
      await p.waitForFunction(() => window.finish !== undefined);
      await input.fill("Claude draft");
      await cards.nth(0).click();
      assert.equal(await input.inputValue(), "GPT draft");
      await p.evaluate(() => window.finish());
      await cards
        .nth(2)
        .getByText(ru ? "Новый ответ" : "New reply")
        .waitFor();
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
      await p.reload();
      await p.locator(".claude-model").waitFor();
      await button(ru ? "Добавить профиль" : "Add profile").click();
      await dialog.getByRole("button", { name: "Claude" }).click();
      await fields.nth(0).fill(ru ? "Мой Claude" : "My Claude");
      await fields.nth(2).fill("sample-only");
      await dialog.locator(".probe").click();
      await dialog
        .getByText(ru ? "Подключение проверено" : "Connection verified")
        .waitFor();
      await shot("add");
      await fields.nth(1).fill("https://example.invalid");
      assert.equal(await fields.nth(2).inputValue(), "");
      await fields.nth(2).fill("sample-only");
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
  await first.getByText("Подключить Claude").click();
  await first.locator(".secret-entry input").fill("sample-only");
  await first.locator('.provider-panel [type="submit"]').click();
  await first.locator(".claude-model").waitFor();
  assert.equal(await first.locator("#sidebar .profile-select").count(), 1);
  assert(!(await first.evaluate(() => window.unexpected)));
  await first.close();
  console.log("First Claude profile without ChatGPT OK");
} finally {
  await browser.close();
  await app.close();
}
