import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  for (const [w, h] of [
    [840, 540],
    [1110, 740],
    [1920, 1080],
  ])
    for (const scale of [1, 1.25, 1.5, 2]) {
      const width = Math.floor(w / scale),
        height = Math.floor(h / scale);
      const page = await browser.newPage({
        locale: "ru-RU",
        viewport: { width, height },
        deviceScaleFactor: scale,
      });
      page.setDefaultTimeout(3000);
      await page.addInitScript(testProfile);
      await page.goto(app.resolvedUrls.local[0]);
      await page.waitForSelector("textarea");
      const fits = () =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector(".compose-controls").getBoundingClientRect()
              .bottom <= innerHeight,
        );
      assert.ok(await fits(), [w, h, scale].join("/"));
      if (width < 960) await page.locator("header button").first().click();
      await page.locator(".new").click();
      assert.ok(await fits());
      const input = page.locator("textarea");
      await input.fill("Привет");
      await input.press("Shift+Enter");
      await input.pressSequentially("мир");
      await input.press("Control+Shift+ArrowLeft");
      assert.equal(
        await input.evaluate((el) =>
          el.value.slice(el.selectionStart, el.selectionEnd),
        ),
        "мир",
      );
      assert.equal(await input.inputValue(), "Привет\nмир");
      await input.press("Enter");
      await page.waitForSelector(".user");
      await page.getByText("Готово", { exact: true }).waitFor();
      assert.ok(await fits(), "После ответа " + [w, h, scale].join("/"));

      await page.close();
    }
  console.log("12 layouts OK");
} finally {
  await browser.close();
  await app.close();
}
