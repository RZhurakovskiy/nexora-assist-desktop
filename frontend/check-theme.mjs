import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage({
    locale: "ru-RU",
    viewport: { width: 1110, height: 740 },
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4000);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  async function palette(name) {
    await page.waitForSelector("html[data-palette=" + name + "]");
    const bg = name === "dark" ? "rgb(25, 25, 25)" : "rgb(255, 255, 255)";
    assert.equal(
      await page
        .locator(".shell")
        .evaluate((el) => getComputedStyle(el).backgroundColor),
      bg,
    );
  }
  await page.addInitScript(testProfile);
  await page.goto(app.resolvedUrls.local[0]);
  await palette("light");
  await click("Настройки");
  await click("Оформление");
  await page.emulateMedia({ colorScheme: "dark" });
  await palette("dark");
  assert.equal(
    await page
      .locator(".settings-page")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(25, 25, 25)",
  );
  await click("Светлая");
  await palette("light");
  await page.reload();
  await palette("light");
  await click("Настройки");
  await click("Оформление");
  await click("Тёмная");
  await page.emulateMedia({ colorScheme: "light" });
  await palette("dark");
  await click("Назад");
  await click("Настройки");
  await click("Оформление");
  await click("Системная");
  await palette("light");
  await click("Назад");
  await click("Открыть сайт");
  await page.emulateMedia({ colorScheme: "dark" });
  await palette("dark");
  assert.equal(
    await page
      .locator(".address")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(30, 29, 31)",
  );
  console.log("OK: light, dark, system, settings, reload, browser");
} finally {
  await browser.close();
  await app.close();
}
