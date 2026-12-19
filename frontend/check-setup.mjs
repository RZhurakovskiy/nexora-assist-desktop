import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
const html = await readFile("../cmd/setup/index.html", "utf8");
const { productName } = JSON.parse(
  await readFile("../wails.json", "utf8"),
).info;
const path = process.env.CLAUDE_SHOTS;
try {
  for (const portable of [false, true])
    for (const scale of [1, 1.25, 1.5, 2]) {
      const page = await browser.newPage({
        viewport: { width: 560, height: 454 },
        deviceScaleFactor: scale,
        reducedMotion: scale === 2 ? "reduce" : "no-preference",
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.evaluate((portable) => {
        window.runtime = {
          BrowserOpenURL: (link) => (window.opened = link),
          Quit: () => {},
        };
        window.go = {
          main: {
            Setup: {
              State: async () => ({
                portable,
                path: "C:\\Проверка кириллицы\\Nexora Assistant Desktop",
                current: {
                  path: "C:\\Users\\Demo\\AppData\\Local\\Programs\\Nexora Assistant Desktop",
                },
                common: { path: "C:\\Program Files\\Nexora Assistant Desktop" },
                percent: 0,
              }),
              Start: async () => {},
              Finish: async () => {},
            },
          },
        };
      }, portable);
      await page.setContent(html);
      assert.equal(await page.title(), productName);
      assert.deepEqual(
        await page.locator("#language button").allTextContents(),
        ["Русский", "English"],
      );
      assert.equal(await page.isVisible("#options"), !portable);
      assert.equal(
        await page.locator("#ru").getAttribute("aria-pressed"),
        "true",
      );
      for (const lang of ["ru", "en"]) {
        if (lang === "en") await page.click("#lang");
        for (const n of [0, 36, 95, 98, 100, -1, -2, -3, -4]) {
          await page.evaluate(
            (n) =>
              draw({
                ...state,
                percent: n,
                path:
                  n < 0
                    ? "C:\\Папка с пробелами\\" +
                      "Длинное имя каталога\\".repeat(8) +
                      "Nexora"
                    : state.portable
                      ? "C:\\Users\\Demo\\AppData\\Local\\Temp\\Nexora"
                      : "C:\\Users\\Demo\\AppData\\Local\\Programs\\Nexora Assistant Desktop",
              }),
            n,
          );
          await page.waitForTimeout(20);
          const label = portable ? "Portable" : "Setup";
          assert.equal(
            await page.textContent("#variant"),
            n < 0 ? productName + " · " + label : label,
          );
          if (n >= 0 && n < 100) {
            const verb = portable
              ? lang === "ru"
                ? "Подготовка"
                : "Preparing"
              : lang === "ru"
                ? "Установка"
                : "Installing";
            assert.equal(
              await page.textContent("#title"),
              verb + " " + productName,
            );
            for (const width of [400, 560]) {
              await page.setViewportSize({ width, height: 454 });
              assert(
                await page
                  .locator("#title")
                  .evaluate(
                    (h) =>
                      h.clientHeight <=
                        parseFloat(getComputedStyle(h).lineHeight) + 1 &&
                      h.scrollWidth <= h.clientWidth + 1,
                  ),
                "Product title should fit on one line: " +
                  [label, lang, width, scale].join(" "),
              );
            }
          } else if (n === 100) {
            assert.equal(
              await page.textContent(portable ? "#title" : "#action"),
              portable
                ? productName
                : (lang === "ru" ? "Запустить " : "Launch ") + productName,
            );
          }
          assert(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth &&
                [...document.querySelectorAll("h1,p,button,a")].every(
                  (e) => e.scrollWidth <= e.clientWidth + 1,
                ),
            ),
          );
          const layout = await page.evaluate(() => {
            const els = [
              ...document.querySelectorAll(
                "header, #logo, #title, #options, #status, #path, #bar, #percent, #action, footer",
              ),
            ].filter((e) => e.clientHeight > 0 && e.clientWidth > 0);
            const bounds = els.map((e) => e.getBoundingClientRect());
            return bounds.every(
              (rect, i) =>
                rect.top >= -1 &&
                rect.bottom <= innerHeight + 1 &&
                (!i || rect.top >= bounds[i - 1].bottom - 1),
            );
          });
          assert(
            layout,
            "Elements overlap or extend past the window: " +
              [portable, scale, lang, n].join(" "),
          );
          if (n === 36) {
            await page.focus("#author");
            await page.keyboard.press("Enter");
            assert(
              await page.evaluate(
                () =>
                  window.opened === "https://github.com/RZhurakovskiy" &&
                  state.percent === 36 &&
                  busy,
              ),
            );
            if (scale === 2)
              assert.equal(
                await page
                  .locator("#logo")
                  .evaluate((e) => getComputedStyle(e).animationName),
                "none",
              );
          }
          if (path && scale === 1.5 && [0, 36, 100, -1].includes(n)) {
            await page.waitForTimeout(400);
            await page.screenshot({
              path:
                path +
                "/setup-" +
                (portable ? "portable" : "install") +
                "-" +
                lang +
                "-" +
                n +
                ".png",
              fullPage: true,
            });
          }
        }
        await page.click("#author");
        assert.equal(
          await page.evaluate(() => window.opened),
          "https://github.com/RZhurakovskiy",
        );
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  console.log("Setup + Portable: 144 language, state and DPI combinations OK");
  for (const registered of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 560, height: 534 },
    });
    page.setDefaultTimeout(4000);
    await page.evaluate((registered) => {
      const current = { path: "D:\\Программы\\Nexora Assistant Desktop" };
      const common = {
        path: "C:\\Program Files\\Nexora Assistant Desktop",
        registered,
        desktop: registered,
        language: registered ? "en" : "ru",
      };
      window.go = {
        main: {
          Setup: {
            State: async () => ({
              current,
              common,
              percent: 0,
              portable: false,
              path: current.path,
            }),
            Browse: async (old, lang) => {
              window.dialog = { old, lang };
              return window.nextPath || "";
            },
            Start: async (value) => {
              if (!value.path) throw "path";
              window.request = value;
            },
          },
        },
      };
    }, registered);
    await page.setContent(html);
    const folder = page.locator("#folder");
    const desktop = page.locator("#desktop");
    await folder.waitFor();
    assert.equal(await page.isChecked("#common"), registered);
    assert.equal(await page.isDisabled("#browse"), registered);
    assert.equal(await folder.isEditable(), !registered);
    assert.equal(await desktop.isChecked(), registered);
    assert.equal(
      await page.getAttribute("html", "lang"),
      registered ? "en" : "ru",
    );
    if (!registered) {
      await folder.fill("");
      await page.click("#action");
      await page.locator("#error").waitFor();
      assert.match(await page.textContent("#error"), /путь/);
      await folder.fill("D:\\Nexora");
      await page.click("#browse");
      assert.equal(await folder.inputValue(), "D:\\Nexora");
      await page.evaluate(
        () => (window.nextPath = "D:\\Папка с пробелами\\Nexora"),
      );
      await page.click("#browse");
      assert.deepEqual(await page.evaluate(() => window.dialog), {
        old: "D:\\Nexora",
        lang: "ru",
      });
      await desktop.check();
      await page.check("#common");
      assert.equal(await desktop.isChecked(), false);
      assert.match(await folder.inputValue(), /Program Files/);
      await page.click("#lang");
      await page.check("#current");
      assert.equal(await folder.inputValue(), "D:\\Папка с пробелами\\Nexora");
    }
    await page.click("#ru");
    assert.equal(await desktop.isChecked(), true);
    const path = await folder.inputValue();
    await page.click("#lang");
    assert.equal(await folder.inputValue(), path);
    await page.click("#action");
    assert.deepEqual(await page.evaluate(() => window.request), {
      path,
      desktop: true,
      allUsers: registered,
      language: "en",
    });
    assert.equal(await page.isVisible("#options"), false);
    await page.evaluate(() => draw({ ...state, percent: 100 }));
    assert.match(
      await page.textContent("#status"),
      registered ? /all users/ : /current user/,
    );
    await page.close();
  }
  console.log("Setup options, updates, validation and language switching OK");
} finally {
  await browser.close();
}
