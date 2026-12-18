import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage({ locale: "ru-RU" });
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    const rows = (n, start = 0) =>
      Array.from({ length: n }, (_, i) => ({
        id: String(i + start),
        role: i % 2 ? "user" : "assistant",
        text: "Строка " + (i + start) + " " + "текст ".repeat(1 + (i % 60)),
        attachments: [],
      }));
    window.go = {
      profiles: {
        Startup: {
          Active: async () => "test",
          Appearance: async () => ({ theme: "graphite" }),
          NotificationsEnabled: async () => false,
        },
      },
      codex: {
        Bridge: {
          Connect: async () => ({
            model: "test",
            profileId: "test",
            messages: rows(10000),
            nextCursor: "page",
          }),
          BrowseHistory: async (profile) => ({
            sources: [{ id: "other", name: "Другой" }],
            threads: [{ id: "a", preview: "Тест " + profile }],
          }),
          ReadHistory: async (profile) => ({
            profileId: profile,
            messages: [
              {
                id: "a",
                text: "Только текст",
                role: "user",
                images: ["hidden"],
              },
            ],
          }),
          Older: async () => ({ messages: rows(30, -30) }),
          Start: async (r) => {
            window.emit = () =>
              window.receive({
                ...r,
                kind: "delta",
                text: "продолжение".repeat(300),
                seq: 1,
              });
          },
        },
      },
    };
    window.runtime = {
      EventsOn: (_, fn) => {
        window.receive = fn;
        return () => {};
      },
    };
  });
  await page.goto(app.resolvedUrls.local[0]);
  await page.waitForSelector("[data-message='399']", { state: "attached" });
  await page.getByText("Загрузить предыдущие сообщения").click();
  await page.waitForSelector("[data-message='-30']", { state: "attached" });
  await page.waitForTimeout(300);
  const offset = () =>
    page
      .locator("[data-message='0']")
      .evaluate(
        (el) =>
          el.getBoundingClientRect().top -
          document.querySelector("section").getBoundingClientRect().top,
      );
  assert.ok(Math.abs(await offset()) < 5, String(await offset()));
  await page.evaluate(() => {
    const row = (i) => document.querySelector('[data-message="' + i + '"]');
    const img = document.createElement("img");
    img.className = "thumb";
    row(-1).append(img);
    img.src = document.querySelector(".avatar").src;
    const range = new Range();
    range.setStartBefore(row(0));
    range.setEndAfter(row(2));
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  await page.waitForTimeout(150);
  assert.ok(Math.abs(await offset()) < 5, String(await offset()));
  await page.evaluate(() =>
    document.addEventListener(
      "copy",
      (event) => {
        window.copied = String(getSelection());
        event.preventDefault();
      },
      { once: true },
    ),
  );
  await page.keyboard.press("Control+c");
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /Строка 0[^]*Строка 1[^]*Строка 2/);
  assert(!copied.includes("Копировать"));
  const input = page.locator(".composer textarea");
  await input.fill("Вопрос");
  await input.press("Enter");
  await page.waitForFunction(() => window.emit);
  const top = () => page.locator("section").evaluate((el) => el.scrollTop);
  await page.locator("section").evaluate((el) => (el.scrollTop = 500));
  await page.waitForTimeout(150);
  const before = await top();
  await page.evaluate(() => window.emit());
  await page.waitForTimeout(120);
  assert.equal(await top(), before);
  await input.fill("черновик");
  await page.locator("nav button").last().click();
  await page.locator("nav button").first().click();
  assert.equal(await input.inputValue(), "черновик");
  assert.equal(await top(), before);
  const click = (name) =>
    page
      .locator("aside, .history")
      .getByRole("button", { name, exact: true })
      .click();
  await click("История бесед");
  await page.getByLabel("Профиль истории").click();
  await page.getByRole("option", { name: "Другой" }).click();
  await page.getByRole("searchbox").fill("Другое");
  await page.getByText("Бесед не найдено").waitFor();
  await page.getByRole("searchbox").fill("тест");
  await click("Тест other");
  assert.equal(
    await page.locator(".history textarea").inputValue(),
    "Я: Только текст",
  );
  await click("Перенести в новый чат");
  assert.equal(await input.inputValue(), "Я: Только текст");
  assert.equal(await page.locator(".thumb").count(), 0);
  await page.locator("nav button").nth(1).click();
  assert.equal(await input.inputValue(), "черновик");
  assert.equal(await top(), before);
  await click("История бесед");
  await click("Тест test");
  assert.equal(
    await page
      .locator(".history")
      .getByRole("button", { name: "Удалить" })
      .isDisabled(),
    true,
  );
  await click("Закрыть");
  console.log("Reading position and cross-profile draft OK");
} finally {
  await browser.close();
  await app.close();
}
