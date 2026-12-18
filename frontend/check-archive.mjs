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
    const p = await browser.newPage({ locale: "ru-RU", viewport: { width, height } });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript((theme) => {
      const archived = [
        "Лендинг для фотостудии",
        "Анимация логотипа Nexora Assist",
        "Как организовать путешествие в Карелию",
        "Подключение локального сервера",
        "Настройка цветовой схемы",
      ].map((preview, i) => ({
        id: String(i),
        preview,
        project: [1, 3, 4].includes(i),
        projectName:
          i === 1 ? "Nexora Assist" : i === 3 ? "NextSite" : undefined,
        otherProject: i === 3,
        updatedAt: 1797321600 - 86400 * i,
      }));
      const state = (text) => ({
        profileId: "test",
        model: "test",
        messages: [{ id: text, role: "user", text, attachments: [] }],
      });
      window.changes = [];
      window.opened = [];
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
                  ? archive
                    ? [{ id: "foreign", preview: "Личная беседа" }]
                    : []
                  : archive
                    ? cursor
                      ? [
                          {
                            id: "extra",
                            preview: "Ещё одна беседа",
                            project: true,
                            projectName: "Галерея",
                          },
                          ...Array.from({ length: 60 }, (_, i) => ({
                            id: "more" + i,
                            preview: "Проект " + i,
                          })),
                        ]
                      : archived
                    : [{ id: "active", preview: "Мой чат" }],
              next: owner === "test" && archive && !cursor ? "next" : "",
            }),
            ReadHistory: async (owner, id, cursor, local) => {
              if (local) window.opened.push(id);
              return {
                ...state(
                  archived.find((item) => item.id === id)?.preview ?? "Мой чат",
                ),
                project: archived.find((item) => item.id === id)?.project,
                local,
              };
            },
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
    const tab = (name) => dialog.getByRole("tab", { name, exact: true });
    const search = dialog.getByRole("searchbox");
    const entries = dialog.locator(".history-entry");
    await dialog.getByText("Лендинг для фотостудии").waitFor();
    assert.equal(await dialog.getByText("В архив", { exact: true }).count(), 0);
    assert.equal(await dialog.locator(".restore").count(), 5);
    assert.equal(await tab("Все").getAttribute("aria-selected"), "true");
    assert.deepEqual(
      await dialog.locator(".history-folder").allTextContents(),
      ["Nexora Assist", "NextSite"],
    );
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
    await tab("Чат").click();
    assert.equal(await entries.count(), 2);
    assert.equal(await dialog.locator(".history-folder").count(), 0);
    await tab("Чат").press("ArrowRight");
    assert.equal(
      await tab("Nexora Code").getAttribute("aria-selected"),
      "true",
    );
    assert.equal(await entries.count(), 3);
    if (process.env.NEXORA_CODEX_ARCHIVE && theme === "light") {
      await p.mouse.move(0, 0);
      await search.click();
      await p.waitForTimeout(200);
      await dialog.screenshot({ path: process.env.NEXORA_CODEX_ARCHIVE });
    }
    await search.fill("nExTsItE");
    assert.equal(await entries.count(), 1);
    await click("Подключение локального сервера");
    await dialog.getByText("Nexora Code · NextSite").waitFor();
    await click("К списку");
    assert.equal(await search.inputValue(), "nExTsItE");
    await tab("Чат").click();
    await dialog.getByText("Бесед не найдено").waitFor();
    await click("Очистить поиск");
    await tab("Чат").press("Home");
    assert.equal(await entries.count(), 5);
    await click("К настройкам");
    await click("Назад");
    if (width < 960) await click("Боковая панель");
    await click("История бесед");
    const profiles = p.getByLabel("Профиль истории");
    await profiles.click();
    await p.getByRole("option", { name: "Личный профиль" }).click();
    await click("Архив");
    await click("Личная беседа");
    assert.equal(
      await dialog.locator(".restore, .danger, textarea").count(),
      0,
    );
    await click("К списку");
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
    await tab("Nexora Code").click();
    await search.fill("ещё");
    await click("Ещё беседы");
    await dialog.getByText("Ещё одна беседа").waitFor();
    await search.fill("галерея");
    assert.equal(await entries.count(), 1);
    await search.fill("");
    await tab("Все").click();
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
    await search.fill("NextSite");
    await click("Восстановить");
    await dialog.getByText(/выберите папку «NextSite»/).waitFor();
    await search.fill("Nexora");
    await click("Восстановить");
    await dialog
      .getByText("Беседа восстановлена в режиме «Nexora Code».")
      .waitFor();
    await search.fill("Лендинг");
    await click("Восстановить");
    await dialog.getByText("Беседа восстановлена в боковой панели.").waitFor();
    assert.deepEqual(await p.evaluate(() => window.changes), [
      ["test", "4", "delete", true],
      ["test", "3", "unarchive", false],
      ["test", "1", "unarchive", false],
      ["test", "0", "unarchive", false],
    ]);
    assert.deepEqual(await p.evaluate(() => window.opened), ["1", "0"]);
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
