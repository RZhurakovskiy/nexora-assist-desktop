// Запуск с Chrome и Vite на порту 5173. Внешние запросы заменены тестовыми ответами.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [width, height, theme] of [
      [1110, 740, "dark"],
      [960, 540, "graphite"],
      [1110, 740, "midnight"],
      [1110, 740, "oled"],
      [840, 540, "light"],
      [840, 540, "dark"],
      [1920, 1080, "light"],
    ]) {
      const p = await browser.newPage({ viewport: { width, height } });
      p.setDefaultTimeout(10000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.addInitScript((theme) => {
        let seq = 0,
          send;
        window.runtime = {
          EventsOn: (_, fn) => {
            send = fn;
            return () => {};
          },
        };
        window.go = {
          profiles: {
            Startup: {
              CountryEnabled: async () => false,
              Country: async () => {
                window.looked = true;
                return "FR";
              },
              TestSpeed: async () => 42,
              SetCountry: async () => {},
              Notes: async () => [],
              NotificationsEnabled: async () => true,
              SetNotifications: async (v) => {
                window.enabled = v;
              },
              Active: async () => "p",
              Appearance: async () => ({ theme }),
            },
          },
          codex: {
            Accounts: {
              List: async () => [
                { id: "p", name: "Первый" },
                { id: "s", name: "Второй" },
              ],
              Connect: async (owner) => ({
                profileId: owner,
                model: "gpt-6.3-astra",
                models: [
                  {
                    model: "gpt-6.3-astra",
                    supportedReasoningEfforts: [{ reasoningEffort: "high" }],
                  },
                  { model: "name".repeat(38) },
                ],
                messages: [],
                nextCursor: "",
              }),
              Mode: async (o, id, project) => ({
                ...(await window.go.codex.Accounts.Connect(o)),
                project,
              }),
              Project: async (_, action) => ({
                folder:
                  action === "choose" ? "C:/Nexora/" + "name".repeat(32) : "",
                skills: action === "install" ? ["frontend-design"] : [],
              }),
              Preferences: async () => {},
              Cancel: async () => window.emit("cancelled", ""),
              Start: async (id, r) => {
                window.emit = (kind, text) =>
                  send({ ...r, kind, text, seq: ++seq });
              },
            },
          },
        };
      }, theme);
      await p.goto("http://127.0.0.1:5173/");
      const draft = p.locator("textarea").first();
      await draft.waitFor();

      await draft.fill("old");
      await p.keyboard.press("Control+n");
      await p.waitForFunction(
        () => document.querySelector("textarea")?.value === "",
      );
      if (width >= 960) await p.keyboard.press("Control+b");
      await p.locator("#sidebar").waitFor({ state: "hidden" });
      await p.keyboard.press("Control+b");
      await p.getByText("Настройки", { exact: true }).click();
      const box = p.getByRole("checkbox", { name: "Системные уведомления" });
      await box.waitFor();
      const modal = p.getByRole("dialog");
      const ax = await modal.ariaSnapshot();
      await p.getByText("Панель и перенос оформления").click();
      const slider = p.getByRole("slider");
      await slider.press("End");
      assert.equal(await slider.inputValue(), "360");
      await p.getByText("Авто", { exact: true }).click();
      const download = p.waitForEvent("download");
      await p.getByText("Экспорт JSON").click();
      const file = await download;
      const path = await file.path();
      const data = JSON.parse(require("fs").readFileSync(path, "utf8"));
      assert.equal(data.width, 0);
      assert.equal(data.theme, theme);
      await p.locator(".upload input").setInputFiles(path);
      await p.getByText("Оформление применено").waitFor();
      await p.getByText("Панель и перенос оформления").click();

      assert(
        ax.includes("Шрифт беседы") &&
          ax.includes("Показывать эмодзи") &&
          ax.includes("Масштаб текста"),
      );
      await p.keyboard.press("Tab");
      assert(await modal.evaluate((e) => e.contains(document.activeElement)));
      const pick = async (label, choice) => {
        const button = p.getByRole("combobox", { name: label });
        await button.press("Enter");
        await p.getByRole("option", { name: choice, exact: true }).click();
      };
      await pick("Шрифт беседы", "Моноширинный");
      await pick("Масштаб текста", "150%");
      await p.getByRole("checkbox", { name: /эмодзи/ }).press("Space");
      assert(await modal.evaluate((e) => e.scrollWidth === e.clientWidth));
      const colors = await modal.evaluate((e) => {
        const css = getComputedStyle(e);
        const L = (key) => {
          const parts = css
            .getPropertyValue("--" + key)
            .trim()
            .slice(1)
            .replace(/^...$/, (x) => [...x].map((c) => c + c).join(""))
            .match(/../g)
            .map((x) => parseInt(x, 16) / 255)
            .map((v) =>
              v < 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4),
            );
          return (
            parts[0] * 0.2126 + parts[1] * 0.7152 + parts[2] * 0.0722 + 0.05
          );
        };
        return [
          ["text", "surface"],
          ["muted", "surface"],
          ["accent", "active"],
          ["on-primary", "primary"],
        ].map(([a, b]) => Math.max(L(a) / L(b), L(b) / L(a)));
      });

      assert(colors.every((v) => v >= 4.5));
      assert.equal(await p.evaluate(() => window.looked), undefined);
      await p.getByText("Показывать страну подключения").click();
      await p.getByText("Франция").waitFor();
      await p.getByText("Проверить скорость").click();
      await p.getByText("42 Мбит/с").waitFor();
      assert(await box.isChecked());
      await box.press("Space");
      await p.waitForFunction(() => window.enabled === false);
      await p.keyboard.press("Escape");
      await p.getByRole("dialog").waitFor({ state: "hidden" });

      await p.emulateMedia({ reducedMotion: "reduce" });
      await p.reload();
      await draft.waitFor();
      assert.equal(
        await p.evaluate(() => document.documentElement.dataset.font),
        "mono",
      );
      assert.equal(
        await draft.evaluate((e) => getComputedStyle(e).fontSize),
        "22.5px",
      );
      assert.equal(
        await p
          .locator(".emblem svg")
          .evaluate((e) => e.getAnimations({ subtree: true }).length),
        0,
      );
      assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
      await draft.fill("Проверка👍");
      await draft.press("Enter");
      await p.locator(".user").waitFor();
      assert.equal(
        (await p.locator(".user").last().innerText()).trim(),
        "Проверка",
      );
      assert.deepEqual(errors, []);
      console.log(width, theme, "ok");
      await p.close();
    }
  } finally {
    await browser.close();
  }
})();
