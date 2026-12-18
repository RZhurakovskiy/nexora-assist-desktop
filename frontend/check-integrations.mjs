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
  for (const colorScheme of ["dark", "light"]) {
    const p = await browser.newPage({
      locale: "ru-RU",
      colorScheme,
      viewport: { width: 1120, height: 760 },
    });
    p.setDefaultTimeout(4000);
    await p.addInitScript({
      content:
        "(" +
        testProfile.toString() +
        ")();(" +
        function () {
          Object.assign(window.runtime, {
            Quit() {},
            WindowIsMaximised: async () => false,
          });
          let rows = [];
          window.go.codex.Accounts.Integrations = async (owner, input) => {
            if (owner !== "local-test") throw Error("profile");
            const { name, action } = input;
            if (action === "add")
              rows.push({
                name,
                enabled: true,
                address: input.command ? "stdio" : new URL(input.url).host,
                status: "ready",
                tools: ["ping"],
                approval: input.approval,
              });
            if (action === "remove") rows = rows.filter((s) => s.name !== name);
            if (action === "disable" || action === "enable") {
              const r = rows.find((s) => s.name === name);
              r.enabled = action === "enable";
              r.status = r.enabled ? "ready" : "disabled";
            }
            return structuredClone(rows);
          };
        }.toString() +
        ")()",
    });
    await p.goto(app.resolvedUrls.local[0]);
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).last().click();
    await click("Интеграции");
    await p.locator(".mc-card").first().waitFor();
    const shot = async (name) => {
      await p.waitForTimeout(300);
      if (process.env.MCP_SCREENSHOTS)
        await p.screenshot({ path: "../screenshots/mcp-" + name + ".png" });
    };
    await shot(colorScheme);
    await p.getByPlaceholder("Поиск сервисов").fill("fig");
    assert.equal(await p.locator(".mc-card").count(), 1);
    await p.locator(".mc-card").click();
    assert.equal(
      await p.locator("input[name=url]").inputValue(),
      "https://mcp.figma.com/mcp",
    );
    await click("Назад");
    await click("Свой MCP-сервер");
    await p.locator("input[name=name]").fill("demo");
    await p.locator("input[name=url]").fill("http://127.0.0.1:8080/mcp");
    if (colorScheme === "dark") await shot("custom");
    await click("Подключить");
    await p.getByText("ping", { exact: true }).waitFor();
    await click("Отключить");
    await click("Включить");
    await click("Удалить");
    await click("Да, удалить");
    await click("Свой MCP-сервер");
    await click("Локальный (stdio)");
    await p.locator("input[name=name]").fill("local");
    await p.locator("input[name=command]").fill("demo-server");
    await p.getByRole("checkbox").check();
    await click("Подключить");
    await p.getByText("ping", { exact: true }).waitFor();
    await p.keyboard.press("Escape");
    await click("Настройки");
    await click("Интеграции");
    await click("Мои подключения · 1");
    assert.equal(await p.locator(".mc-card").count(), 1);
    await p.setViewportSize({ width: 420, height: 270 });
    assert.ok(
      await p
        .locator(".integrations")
        .evaluate((e) => e.scrollWidth <= e.clientWidth),
    );
    await p.close();
  }
  console.log("MCP UI OK");
} finally {
  await browser.close();
  await app.close();
}
