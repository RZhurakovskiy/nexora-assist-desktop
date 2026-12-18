import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";

const servers = [];
async function fixture(block = false) {
  const server = createServer((req, res) => {
    if (block)
      res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("Content-Type", "text/html");
    res.end(
      "<main>preview " +
        server.address().port +
        "</main><script>document.title=typeof window.go+'/'+typeof window.runtime</script>",
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return "http://localhost:" + server.address().port;
}
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage({ locale: "ru-RU", viewport: { width: 840, height: 540 } });
  page.setDefaultTimeout(4000);
  await page.addInitScript(testProfile);
  await page.goto(app.resolvedUrls.local[0]);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.waitForSelector("textarea");
  // После входа проверяем веб-режим без моста Wails.
  await page.evaluate(() => {
    delete window.go;
    delete window.runtime;
  });
  await click("Открыть сайт");
  const field = page.getByLabel("Адрес сайта");
  const open = async (url) => {
    await field.fill(url);
    await field.press("Enter");
  };
  const a = await fixture(),
    b = await fixture(),
    blocked = await fixture(true);
  const check = async (url) => {
    await page
      .frameLocator("iframe")
      .getByText("preview " + new URL(url).port)
      .waitFor();
    const frame = page.frames().find((f) => f.url().startsWith(url));
    assert.equal(await frame.title(), "undefined/undefined");
    assert.equal(
      await frame.evaluate(() => {
        try {
          return typeof parent.document;
        } catch {
          return "isolated";
        }
      }),
      "isolated",
    );
  };
  await open(a);
  await check(a);
  await open(b);
  await check(b);
  await click("Назад");
  await check(a);
  await click("Вперёд");
  await check(b);
  await click("Обновить");
  await check(b);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    840,
  );
  await click("К чату");
  await click("Открыть сайт");
  await check(b);
  const denied = page.waitForEvent("console", (m) =>
    m.text().includes("frame-ancestors"),
  );
  await open(blocked);
  await denied;
  await click("Закрыть браузер");
  assert.equal(await page.locator("iframe").count(), 0);
  console.log("OK: two ports, isolation, history, refresh, CSP, close");
} finally {
  await browser.close();
  app.httpServer.close();
  servers.forEach((s) => s.close());
}
