import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const project of [true, false]) {
    const page = await browser.newPage({ locale: "ru-RU" });
    page.setDefaultTimeout(5000);
    await page.addInitScript((project) => {
      const listeners = new Set();
      window.runtime = {
        EventsOn: (_, fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
      let other = false;
      const saved = () =>
        other
          ? { c: "Другой проект" }
          : JSON.parse(localStorage.testHistory || '{"a":"Первый вопрос"}');
      const folder = () => (other ? "C:\\other" : "C:\\project");
      const session = (conversationId, local) => ({
        profileId: "p",
        model: "test",
        project,
        local,
        conversationId,
        folder: project ? folder() : undefined,
        messages: [
          {
            id: conversationId,
            role: "user",
            text: saved()[conversationId],
            attachments: [],
          },
        ],
      });
      window.go = {
        profiles: {
          Startup: {
            Active: async () => "p",
            Appearance: async () => ({ theme: "graphite" }),
            NotificationsEnabled: async () => false,
          },
        },
        codex: {
          Accounts: {
            List: async () => [{ id: "p", name: "Профиль 2" }],
            Connect: async (_, local) =>
              session(localStorage.last || "a", local),
            Limits: async () => ({}),
            Project: async () => {
              other = !other;
              return { folder: folder(), changed: true, skills: [] };
            },
            BrowseHistory: async () => ({
              threads: Object.entries(saved()).map(([id, preview]) => ({
                id,
                preview,
                project,
              })),
            }),
            ReadHistory: async (_, profile, id, cursor, local) =>
              session(id, local),
            Start: async (_, request) => {
              localStorage.testHistory = JSON.stringify({
                ...saved(),
                b: request.text,
              });
              localStorage.last = "b";
              const emit = (kind, seq) =>
                listeners.forEach((fn) =>
                  fn({
                    ...request,
                    kind,
                    seq,
                    conversationId: "b",
                    text: "Ответ",
                  }),
                );
              window.finish = () => emit("completed", 2);
              emit("delta", 1);
            },
          },
        },
      };
    }, project);
    await page.goto(app.resolvedUrls.local[0]);
    const row = (text) =>
      page.locator("#sidebar nav .row").filter({ hasText: text });
    const first = row("Первый вопрос");
    const second = row("Второй вопрос");
    await first.waitFor();
    await page.locator("#sidebar .new").click();
    const input = page.locator(".composer textarea");
    await input.fill("Второй вопрос");
    await input.press("Enter");
    await page.waitForFunction(() => window.finish);
    await second.waitFor();
    await first.click();
    await page.locator('section [data-message="a"]').waitFor();
    await page.evaluate(() => window.finish());
    await second.click();
    await page.locator("section").getByText("Ответ", { exact: true }).waitFor();
    console.log({ project, firstSend: "OK" });
    await page.reload();
    await second.waitFor();
    await first.click();
    await page.locator('section [data-message="a"]').waitFor();
    assert.equal(await first.count(), 1);
    assert.equal(await second.count(), 1);
    console.log({ project, restart: "OK" });
    if (project) {
      const choose = page.locator(".project-folder");
      await choose.click();
      await row("Другой проект").waitFor();
      assert.equal(await first.count(), 0);
      await choose.click();
      await first.waitFor();
      await second.click();
      await page.locator('section [data-message="b"]').waitFor();
      assert.equal(await row("Другой проект").count(), 0);
      assert.equal(await first.count(), 1);
      assert.equal(await second.count(), 1);
      console.log("Project switch and return OK");
    }
    await page.close();
  }
} finally {
  await browser.close();
  await app.close();
}
