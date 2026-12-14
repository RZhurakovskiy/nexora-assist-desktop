import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    const rows = (n, start = 0) =>
      Array.from({ length: n }, (_, i) => ({
        id: String(i + start),
        role: i % 2 ? "user" : "assistant",
        text: "Строка " + (i + start) + " " + "текст ".repeat(1 + (i % 60)),
        attachments: [],
      }));
    window.go = {
      codex: {
        Bridge: {
          Connect: async () => ({
            model: "test",
            profileId: "test",
            messages: rows(400),
            nextCursor: "page",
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
  await page.getByText("Подключить Codex").click();
  await page.waitForSelector("[data-message='399']", { state: "attached" });
  const input = page.locator("textarea");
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
  console.log("Reading position OK");
} finally {
  await browser.close();
  await app.close();
}
