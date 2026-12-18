// Запуск при работающем Vite на порту 5173 и установленном Chrome.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const count of [1, 2, 5, 10])
      for (const theme of ["dark", "light"])
        for (const [width, height] of [
          [840, 540],
          [1110, 740],
          [1920, 1080],
        ]) {
          const p = await browser.newPage({ locale: "ru-RU", viewport: { width, height } });
          p.setDefaultTimeout(3000);
          const errors = [];
          p.on("pageerror", (e) => errors.push(e.message));
          await p.addInitScript(
            ([theme, count]) => {
              window.go = {
                profiles: {
                  Startup: {
                    Active: async () => "p",
                    Appearance: async () => ({ theme }),
                  },
                },
                codex: {
                  Accounts: {
                    List: async () =>
                      Array.from({ length: count }, (_, i) => ({
                        id: i ? "s" + i : "p",
                        name:
                          (i === 0
                            ? "marina.sokolova"
                            : i === 1
                              ? "alexander.long-profile-name+project" + i
                              : "user" + i) + "@example.org",
                      })),
                    Connect: async (owner) => ({
                      profileId: owner,
                      limits: {
                        primary: {
                          usedPercent: 22,
                          windowDurationMins: 300,
                          resetsAt: Math.floor(Date.now() / 1000) + 7000,
                        },
                        secondary: {
                          usedPercent: 53,
                          windowDurationMins: 10080,
                          resetsAt: Math.floor(Date.now() / 1000) + 360000,
                        },
                      },
                      model: "gpt-6.3-astra",
                      models: [
                        {
                          model: "gpt-6.3-astra",
                          supportedReasoningEfforts: [
                            { reasoningEffort: "high" },
                          ],
                        },
                        { model: "name".repeat(38) },
                      ],
                      messages: [
                        {
                          id: "first",
                          role: "user",
                          text: "Запусти локальный сайт текущего проекта",
                          attachments: [],
                        },
                      ],
                      nextCursor: "",
                    }),
                    Mode: async (o, id, project) => ({
                      ...(await window.go.codex.Accounts.Connect(o)),
                      project,
                    }),
                  },
                },
              };
            },
            [theme, count],
          );
          await p.goto("http://127.0.0.1:5173/");
          const draft = p.locator("textarea").first();
          await draft.waitFor();

          const panel = p.getByRole("button", { name: "Боковая панель" });
          const cards = p.locator("#sidebar .profile-cards .profile-select");
          const show = async () => {
            if (width < 960) await panel.click();
            await cards.first().waitFor();
          };
          await show();
          assert.equal(await cards.count(), count);
          await cards.last().locator(".quota").first().waitFor();
          const meter = cards
            .first()
            .locator('.quota[data-level="ok"]')
            .first();
          assert(
            await meter.evaluate((el) => {
              const accent = getComputedStyle(el)
                .getPropertyValue("--accent")
                .trim();
              const color = getComputedStyle(el.querySelector("b")).color;
              return (
                getComputedStyle(el).getPropertyValue("--ink").trim() ===
                  accent &&
                color ===
                  getComputedStyle(el.querySelector(".quota-track span"))
                    .backgroundColor
              );
            }),
          );
          assert(!(await cards.first().innerText()).includes("@"));
          const prompt = "Запусти локальный сайт текущего проекта";
          assert(!(await p.locator("header").innerText()).includes(prompt));
          assert(
            (await p.locator("#sidebar nav").innerText()).includes(prompt),
          );
          if (count >= 5) {
            const list = p.locator("#sidebar .profile-cards");
            const before = await list.evaluate((el) => el.scrollTop);
            await cards.last().focus();
            assert(
              await list.evaluate(
                (el, top) =>
                  el.scrollHeight > el.clientHeight && el.scrollTop > top,
                before,
              ),
            );
            await cards.first().focus();
          }
          const nav = await p.locator("#sidebar nav").boundingBox();
          assert(nav.height >= 35);
          assert(
            await p
              .locator("#sidebar")
              .evaluate((el) => el.scrollWidth === el.clientWidth),
          );
          await cards.first().click();
          await draft.fill("черновик");
          await show();
          await cards.last().press("Enter");
          await draft.waitFor();
          if (count > 1) {
            assert.equal(await draft.inputValue(), "");
            await draft.fill("другой");
            await show();
            await cards.first().click();
            await p.waitForFunction(
              () => document.querySelector("textarea")?.value === "черновик",
            );
          }
          await p.locator(".mode-switch button").last().click();
          await p.locator(".project-folder").waitFor();
          assert(!(await p.locator("header").innerText()).includes(prompt));
          await p.locator(".mode-switch button").first().press("Space");
          await p.waitForFunction(
            () => document.querySelector("textarea")?.value === "черновик",
          );
          assert.deepEqual(errors, []);
          console.log(count, theme, width, "ok");
          await p.close();
        }
  } finally {
    await browser.close();
  }
})();
