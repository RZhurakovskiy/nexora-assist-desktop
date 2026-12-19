import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  for (const locale of ["ru-RU", "en-US", "zh-CN"]) {
    const p = await browser.newPage({
      locale,
      colorScheme: "dark",
      viewport: { width: 1120, height: 760 },
    });
    p.setDefaultTimeout(4000);
    await p.addInitScript({
      content:
        "(" +
        testProfile.toString() +
        ")();(" +
        function () {
          const api = window.go.codex.Accounts;
          api.List = async () => [{ id: "local-test", name: "Alex" }];
          const start = api.Start;
          api.Start = async (owner, req) => {
            window.lastRequest = req;
            return start(owner, req);
          };
          window.go.profiles.Startup.SetLanguage = async (code) => {
            window.nativeLanguage = code;
          };
          Object.assign(window.runtime, {
            Quit() {},
            WindowIsMaximised: async () => false,
          });
        }.toString() +
        ")()",
    });
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const group = (name) => p.getByRole("group", { name, exact: true });
    await p.goto(app.resolvedUrls.local[0]);
    const input = p.locator("textarea").first();
    await input.fill("Тест / Draft");
    assert.equal(await p.locator("html").getAttribute("lang"), "ru");
    await click("Настройки");
    const ui = group("Язык интерфейса");
    await ui.waitFor();
    assert.deepEqual(await ui.getByRole("button").allTextContents(), [
      "Русский",
      "English",
    ]);
    const shot = async (lang) => {
      if (process.env.LANGUAGE_SCREENSHOTS && locale === "ru-RU") {
        await p.waitForTimeout(300);
        await p.screenshot({
          path: "../screenshots/language-" + lang + ".png",
        });
      }
    };
    await shot("ru");
    await ui.getByText("English").click();
    await group("Response language").getByText("Русский").click();
    await p.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    assert.equal(await p.evaluate(() => window.nativeLanguage), "en");
    await shot("en");
    await p.keyboard.press("Escape");
    assert.equal(await input.inputValue(), "Тест / Draft");
    await p.reload();
    await input.waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), "en");
    await input.fill("Test");
    await input.press("Enter");
    await p.waitForFunction(() => window.lastRequest);
    assert.deepEqual(
      await p.evaluate(() => [
        window.lastRequest.text,
        window.lastRequest.replyLanguage,
      ]),
      ["Test", "ru"],
    );
    await click("Settings");
    await group("Interface language").getByText("Русский").click();
    assert.equal(await p.locator("html").getAttribute("lang"), "ru");
    await p.evaluate(() => localStorage.setItem("nexora.language", "auto"));
    await p.reload();
    await input.waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), "ru");
    await p.close();
  }
  console.log(
    "Language switching, draft, reload, Russian default and reply preference OK",
  );
} finally {
  await browser.close();
  await app.close();
}
