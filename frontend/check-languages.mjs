import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";
const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  for (const locale of ["ru-RU", "en-US", "fr-FR"]) {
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
    const expected = locale === "ru-RU" ? "ru" : "en";
    const other = expected === "ru" ? "en" : "ru";
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    const group = (name) => p.getByRole("group", { name, exact: true });
    await p.goto(app.resolvedUrls.local[0]);
    const input = p.locator("textarea").first();
    await input.fill("Тест / Draft");
    assert.equal(await p.locator("html").getAttribute("lang"), expected);
    await click(expected === "ru" ? "Настройки" : "Settings");
    const ui = group(
      expected === "ru" ? "Язык интерфейса" : "Interface language",
    );
    await ui
      .getByText(other === "ru" ? "Русский" : "English", { exact: true })
      .click();
    const replies = group(
      other === "ru" ? "Язык ответов" : "Response language",
    );
    await replies
      .getByText(expected === "ru" ? "Русский" : "English", { exact: true })
      .click();
    await p
      .getByRole("heading", {
        name: other === "ru" ? "Настройки" : "Settings",
        exact: true,
      })
      .waitFor();
    assert.equal(await p.evaluate(() => window.nativeLanguage), other);
    if (process.env.LANGUAGE_SCREENSHOTS && locale !== "fr-FR") {
      await p.waitForTimeout(300);
      await p.screenshot({ path: "../screenshots/language-" + other + ".png" });
    }
    await p.keyboard.press("Escape");
    assert.equal(await input.inputValue(), "Тест / Draft");
    await p.reload();
    await input.waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), other);
    await input.fill("Test");
    await input.press("Enter");
    await p.waitForFunction(() => window.lastRequest);
    assert.deepEqual(
      await p.evaluate(() => [
        window.lastRequest.text,
        window.lastRequest.replyLanguage,
      ]),
      ["Test", expected],
    );
    await click(other === "ru" ? "Настройки" : "Settings");
    await group(other === "ru" ? "Язык интерфейса" : "Interface language")
      .getByText(other === "ru" ? "Как в системе" : "System default")
      .click();
    assert.equal(await p.locator("html").getAttribute("lang"), expected);
    await p.close();
  }
  console.log(
    "Language switching, draft, reload, fallback and reply preference OK",
  );
} finally {
  await browser.close();
  await app.close();
}
