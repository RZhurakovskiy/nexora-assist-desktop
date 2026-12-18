// Vite на 5173. Измеряем удерживаемую память на тестовых данных.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      locale: "ru-RU",
      viewport: { width: 1100, height: 720 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      let n = 0;
      window.go = {
        profiles: {
          Startup: {
            Active: async () => "p",
            Appearance: async () => ({ theme: "dark" }),
          },
        },
        codex: {
          Accounts: {
            List: async () => [
              { id: "p", name: "A" },
              { id: "q", name: "B" },
            ],
            Connect: async (profileId) => ({
              profileId,
              model: "test",
              project: true,
              messages: [],
            }),
            Project: async () => ({
              folder: "folder" + ++n,
              skills: [],
              changed: true,
            }),
            ProjectChanges: async () => [
              {
                path: "src/index.html",
                patch: "@@ -0,0 +1,80 @@\n" + "+<h1>Проект</h1>\n".repeat(80),
                local: true,
              },
            ],
          },
        },
      };
    });
    const port = process.env.NEXORA_DIST ? 4173 : 5173;
    await page.goto("http://127.0.0.1:" + port + "/");
    const mark = page.locator(".emblem");
    await mark.waitFor();
    assert.equal(await mark.locator("[stroke-dasharray]").count(), 0);
    assert.equal(await mark.locator(".meteors use").count(), 3);
    if (process.env.NEXORA_PREVIEW) {
      await mark.evaluate((el) =>
        el.getAnimations({ subtree: true }).forEach((a) => {
          a.pause();
          a.currentTime = 420;
        }),
      );
      await page.waitForTimeout(100);
      await mark.screenshot({
        path: require("node:path").resolve(
          __dirname,
          "../screenshots/nexora-meteors-12ac.png",
        ),
      });
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await mark.evaluate((el) => el.getAnimations({ subtree: true }).length),
      0,
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const samples = [];
    const cycles = process.env.NEXORA_LONG ? 125 : 35;
    for (let i = 1; i <= cycles; i++) {
      await page.evaluate(async (i) => {
        const click = async (selector) => {
          const button = document.querySelector(selector);
          if (!button || button.disabled) throw Error(selector);
          button.click();
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        };
        await click(".browser-launch");
        await click(".browser-tools > button:last-child");
        await click("#sidebar .profile-card:last-child .profile-select");
        await click("#sidebar .profile-card:first-child .profile-select");
        await click(".project-folder");
        if (
          document.querySelector(".project-folder span").textContent !==
          "folder" + i
        )
          throw Error("project");
      }, i);
      await page.locator(".review-trigger").click();
      await page.locator(".rv-cell.add").first().waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".review-drawer").waitFor({ state: "detached" });
      if (i % 10 === 5) {
        await page.waitForTimeout(300);
        await cdp.send("HeapProfiler.collectGarbage");
        const { metrics } = await cdp.send("Performance.getMetrics");
        const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
        samples.push(m);
        console.log(
          i,
          Math.round(m.JSHeapUsedSize / 1024),
          "KiB",
          m.Nodes,
          "nodes",
          m.JSEventListeners,
          "listeners",
        );
      }
    }
    const base = samples[1],
      last = samples.at(-1);
    assert(last.Nodes < base.Nodes + 100, "Остались узлы закрытых панелей");
    assert(
      last.JSEventListeners < base.JSEventListeners + 15,
      "Растёт число обработчиков",
    );
    assert(
      last.JSHeapUsedSize < base.JSHeapUsedSize + 2 * 1024 * 1024,
      "Рост кучи превысил 2 МиБ",
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
