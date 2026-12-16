// Изолированное окно Chrome, локальные данные. Запуск после npm run build.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [theme, width, height] of [
    ["graphite", 1160, 760],
    ["light", 480, 610],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript((theme) => {
      const archived = [
        "Лендинг для фотостудии",
        "Анимация логотипа Nexora Assist",
        "Сравнение версий проекта и подсветка изменений в файлах",
        "Подключение локального сервера",
        "Настройка цветовой схемы",
      ].map((preview, i) => ({
        id: String(i),
        preview,
        updatedAt: 1797321600 - 86400 * i,
      }));
      const state = (text) => ({
        profileId: "test",
        model: "test",
        messages: [{ id: text, role: "user", text, attachments: [] }],
      });
      window.changes = [];
      window.go = {
        profiles: {
          Startup: {
            Active: async () => "test",
            Appearance: async () => ({ theme }),
            NotificationsEnabled: async () => false,
          },
        },
        codex: {
          Bridge: {
            Connect: async () => state("Мой чат"),
            BrowseHistory: async (owner, archive, cursor) => ({
              sources: [
                { id: "test", name: "Работа" },
                { id: "other", name: "Личный профиль" },
              ],
              threads:
                owner === "other"
                  ? []
                  : archive
                    ? cursor
                      ? [
                          { id: "extra", preview: "Ещё одна беседа" },
                          ...Array.from({ length: 60 }, (_, i) => ({
                            id: "more" + i,
                            preview: "Проект " + i,
                          })),
                        ]
                      : archived
                    : [{ id: "active", preview: "Мой чат" }],
              next: owner === "test" && archive && !cursor ? "next" : "",
            }),
            ReadHistory: async (owner, id, cursor, local) => ({
              ...state(
                archived.find((item) => item.id === id)?.preview ?? "Мой чат",
              ),
              local,
            }),
            ChangeHistory: async (...args) => {
              window.changes.push(args);
              return [];
            },
          },
        },
      };
    }, theme);
    await p.goto(app.resolvedUrls.local[0]);
    const button = (name) => p.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const draft = p.locator(".composer textarea");
    await draft.fill("Мой черновик");
    if (width < 960) await click("Боковая панель");
    await click("Настройки");
    await click("Архив бесед");
    const dialog = p.locator(".history");
    await dialog.getByText("Лендинг для фотостудии").waitFor();
    assert.equal(await dialog.getByText("В архив", { exact: true }).count(), 0);
    assert.equal(await dialog.locator(".restore").count(), 5);
    assert(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          [...el.querySelectorAll(".history-entry")].every(
            (row) => row.scrollWidth <= row.clientWidth,
          ),
      ),
    );
    if (process.env.NEXORA_ARCHIVE && theme === "graphite") {
      await p.mouse.move(0, 0);
      await p.waitForTimeout(200);
      await dialog.screenshot({ path: process.env.NEXORA_ARCHIVE });
    }
    await click("К настройкам");
    await click("Закрыть");
    await click("История бесед");
    const profiles = p.getByLabel("Профиль истории");
    await profiles.click();
    await p.getByRole("option", { name: "Личный профиль" }).click();
    await click("Архив");
    await dialog.getByText("Архив пуст").waitFor();
    await profiles.click();
    await p.getByRole("option", { name: "Работа" }).click();
    await click("К истории");
    await click("Архив");
    await click("Лендинг для фотостудии");
    assert.equal(await dialog.getByText("В архив", { exact: true }).count(), 0);
    assert.equal(await dialog.getByText("Открыть", { exact: true }).count(), 0);
    await click("К списку");
    await click("Удалить беседу Настройка цветовой схемы");
    await click("Отмена");
    assert.equal(await p.evaluate(() => window.changes.length), 0);
    await click("Удалить беседу Настройка цветовой схемы");
    await click("Подтвердить удаление");
    await dialog.getByText("Беседа удалена.").waitFor();
    const search = dialog.getByRole("searchbox");
    await search.fill("ещё");
    await click("Ещё беседы");
    await dialog.getByText("Ещё одна беседа").waitFor();
    await search.fill("");
    assert(
      await dialog
        .locator(".history-scroll")
        .evaluate(
          (el) =>
            el.scrollHeight > el.clientHeight &&
            el.scrollWidth <= el.clientWidth,
        ),
    );
    await dialog.getByText("Проект 59").scrollIntoViewIfNeeded();
    assert(await search.isVisible());
    await search.fill("Лендинг");
    await click("Восстановить");
    await dialog.getByText("Беседа восстановлена в боковой панели.").waitFor();
    assert.deepEqual(await p.evaluate(() => window.changes), [
      ["test", "4", "delete", true],
      ["test", "0", "unarchive", false],
    ]);
    await click("Закрыть");
    await p
      .locator("nav")
      .getByText(/Лендинг для фотостудии/)
      .waitFor();
    assert.equal(await draft.inputValue(), "Мой черновик");
    assert.deepEqual(errors, []);
    console.log(theme, "archive, preview, restore, deletion and draft OK");
    await p.close();
  }
} finally {
  await browser.close();
  await app.close();
}
