import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  for (const locale of ["ru-RU", "zh-CN"]) {
    const p = await browser.newPage({
      locale,
      colorScheme: "dark",
      viewport: { width: 1120, height: 760 },
    });
    p.setDefaultTimeout(5000);
    await p.addInitScript({
      content:
        "(" +
        testProfile.toString() +
        ")();(" +
        function () {
          const api = window.go.codex.Accounts;
          const quota = (usedPercent) => ({
            primary: { usedPercent, windowDurationMins: 300 },
            secondary: { usedPercent: 40, windowDurationMins: 10080 },
          });
          api.List = async () => [
            { id: "local-test", name: "Alex" },
            { id: "two", name: "Sam" },
          ];
          api.Connect = async (id) => ({
            profileId: id,
            model: "test",
            messages: [],
            limits: quota(id === "two" ? 38 : 21),
          });
          window.calls = [];
          api.Limits = async (id) => {
            window.calls.push(id);
            if (window.calls.length === 1) throw Error("offline");
            await new Promise((resolve) => (window.release = resolve));
            return quota(15);
          };
        }.toString() +
        ")()",
    });
    await p.goto(app.resolvedUrls.local[0]);
    const cards = p.locator("#sidebar .profile-cards");
    const active = cards.locator("[aria-pressed=true]");
    const refresh = cards.getByRole("button", {
      name: locale === "ru-RU" ? "Обновить лимиты" : "Refresh limits",
    });
    await active.getByText("79%").waitFor();
    await cards.getByText("62%").waitFor();
    const input = p.locator("textarea").first();
    await input.fill("Draft");
    await refresh.click();
    await active.locator("[data-level=stale]").first().waitFor();
    assert.match(await active.innerText(), /79%/);
    if (process.env.REFRESH_SCREENSHOT && locale === "ru-RU")
      await cards.screenshot({ path: "../screenshots/refresh-limits.png" });
    await refresh.click();
    await p.waitForFunction(() => !!window.release);
    assert.ok(await refresh.isDisabled());
    await p.evaluate(() => window.release());
    await active.getByText("85%").waitFor();
    assert.equal(await active.locator("[data-level=stale]").count(), 0);
    assert.equal(await input.inputValue(), "Draft");
    assert.deepEqual(await p.evaluate(() => window.calls), [
      "local-test",
      "local-test",
    ]);
    await cards.getByText("Sam").click();
    await active.getByText("Sam").waitFor();
    assert.equal(
      await cards.locator(".profile-card").last().getByRole("button").count(),
      2,
    );
    await p.close();
  }
  console.log("Quota retry and language fallback OK");
} finally {
  await browser.close();
  await app.close();
}
