// Vite на 5173. Измеряем удерживаемую память на тестовых данных.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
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
          },
        },
      };
    });
    await page.goto("http://127.0.0.1:5173/");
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
    for (let i = 1; i <= 35; i++) {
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
        await click("#sidebar .profile-cards button:last-child");
        await click("#sidebar .profile-cards button:first-child");
        await click(".project-folder");
        if (document.querySelector(".project-folder").title !== "folder" + i)
          throw Error("project");
      }, i);
      if (i % 10 === 5) {
        await cdp.send("HeapProfiler.collectGarbage");
        const { metrics } = await cdp.send("Performance.getMetrics");
        const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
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
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
