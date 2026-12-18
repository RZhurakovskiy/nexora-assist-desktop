import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  ignoreDefaultArgs: ["--hide-scrollbars"],
});
try {
  for (const [width, height, colorScheme] of [
    [840, 540, "light"],
    [1120, 760, "dark"],
    [1860, 1040, "dark"],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height },
      colorScheme,
    });
    p.setDefaultTimeout(4000);
    await p.addInitScript(testProfile);
    await p.addInitScript(() => {
      Object.assign(window.runtime, {
        Quit() {},
        WindowIsMaximised: async () => false,
      });
      Object.assign(window.go.codex.Accounts, {
        BrowseHistory: async () => [],
        Integrations: async () => [],
      });
    });
    await p.goto(app.resolvedUrls.local[0]);
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    if (width < 960) await click("Боковая панель");
    await click("Настройки");
    assert.equal(await p.getByRole("dialog").count(), 0);
    assert.equal(await p.locator(".shell").isVisible(), false);
    for (const name of ["Общие", "Оформление", "Профиль", "Сеть"]) {
      await click(name);
      const section = p.locator(".settings-section:visible");
      await section.getByRole("heading", { name, exact: true }).waitFor();
      assert(
        await section.evaluate(
          (el) => el.scrollWidth <= el.clientWidth && el.clientWidth > 500,
        ),
      );
      if (process.env.SETTINGS_SHOTS && name !== "Профиль" && name !== "Сеть") {
        await p.screenshot({
          path: process.env.SETTINGS_SHOTS + "/" + width + "-" + name + ".png",
        });
      }
    }
    await p.keyboard.press("Escape");
    await p.locator(".shell").waitFor();
    await p.close();
  }
  console.log("Settings navigation and layout OK");
} finally {
  await browser.close();
  await app.close();
}
