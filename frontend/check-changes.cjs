// Запуск с локальным Vite. Все профили, сессии и правки тестовые.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      locale: "ru-RU",
      viewport: { width: 1180, height: 855 },
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name) => {
      if (process.env.NEXORA_CHANGE_PREVIEW) {
        await page.waitForTimeout(260);
        await page.screenshot({
          path:
            process.env.NEXORA_CHANGE_PREVIEW + "/nexora-" + name + "-8ce2.png",
        });
      }
    };
    await page.addInitScript(() => {
      const listeners = new Set();
      const profiles = [
        { id: "a", name: "roman@example.org" },
        { id: "b", name: "Алексей" },
        { id: "c", name: "Учёба" },
      ];
      const session = (id, project = true) => {
        const quota = (usage, minutes, reset) => ({
          usedPercent: usage,
          windowDurationMins: minutes,
          resetsAt: Math.floor(Date.now() / 1000) + reset,
        });
        const n = profiles.findIndex((p) => p.id === id);
        return {
          profileId: id,
          profileName:
            localStorage.getItem("profile-" + id) ||
            (id === "a" ? "Роман" : ""),
          project,
          folder: project ? "C:/Work/line-report" : undefined,
          fullAccess: localStorage.getItem("access-" + id) === "true",
          model: "gpt-6.3-astra",
          messages: [],
          limits: {
            primary: quota([32, 5, 72][n], 300, [17100, 13500, 7380][n]),
            secondary: quota(
              [13, 1, 39][n],
              10080,
              [505200, 466800, 208800][n],
            ),
          },
        };
      };
      window.runtime = {
        EventsOn: (_, fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
      window.go = {
        profiles: {
          Startup: {
            Active: async () => "a",
            Appearance: async () => ({ theme: "dark" }),
            Notes: async () => [],
            CountryEnabled: async () => false,
            NotificationsEnabled: async () => false,
          },
        },
        codex: {
          Accounts: {
            List: async () => profiles,
            Connect: async (id) => session(id),
            Mode: async (id, local, project) => session(id, project),
            SetFullAccess: async (id, enabled) => {
              if (window.denySave) throw Error("test");
              localStorage.setItem("access-" + id, String(enabled));
            },
            RenameProfile: async (id, name) =>
              localStorage.setItem("profile-" + id, name),
            Project: async () => ({
              folder: "C:/Work/line-report",
              skills: [],
              changed: false,
            }),
            Limits: async (id) => session(id).limits,
            Start: async (id, r) => {
              window.lastRequest = r;
              let seq = 0;
              const send = (kind, text) => {
                seq++;
                listeners.forEach((fn) => fn({ ...r, kind, text, seq }));
              };
              if (r.text === "Ещё вопрос") {
                send("delta", "Готово.");
                send("completed", "");
                return;
              }
              send(
                "delta",
                "Добавил расчёт процента брака и вывел его в отчёт по смене. Если за смену ничего не выпустили, программа покажет 0%.",
              );
              send("action", "Команда · cargo test\n3 passed");
              send(
                "diff",
                [
                  "diff --git a/src/main.rs b/src/main.rs",
                  "--- a/src/main.rs",
                  "+++ b/src/main.rs",
                  "@@ -6,3 +6,4 @@",
                  " fn main() {",
                  '-    println!("Выпуск: {produced}");',
                  "+    let rate = defect_rate(produced, defects);",
                  '+    println!("Брак за смену: {rate:.1}%");',
                  " }",
                  "diff --git a/src/report.rs b/src/report.rs",
                  "--- a/src/report.rs",
                  "+++ b/src/report.rs",
                  "@@ -0,0 +1,5 @@",
                  "+pub fn defect_rate(total: u32, defects: u32) -> f64 {",
                  "+    if total == 0 { return 0.0; }",
                  "+    let ratio = defects as f64 / total as f64;",
                  "+    ratio * 100.0",
                  "+}",
                  "diff --git a/tests/report.rs b/tests/report.rs",
                  "--- a/tests/report.rs",
                  "+++ b/tests/report.rs",
                  "@@ -0,0 +1,5 @@",
                  "+#[test]",
                  "+fn calculates_defect_rate() {",
                  "+    assert_eq!(defect_rate(0, 0), 0.0);",
                  "+    assert_eq!(defect_rate(200, 3), 1.5);",
                  "+}",
                ].join("\n"),
              );
              send("completed", "");
            },
          },
        },
      };
    });
    await page.goto("http://127.0.0.1:5173/");
    const byName = (name) => page.getByText(name, { exact: true });
    const access = page.locator(".access");
    const clickAccess = async () => {
      await access.click();
      await shot("access");
      await byName("Дать полный доступ").click();
    };
    const cards = page.locator("#sidebar .profile-cards .profile-select");
    const input = page.getByLabel("Сообщение", { exact: true });
    const send = async (text) => {
      await input.fill(text);
      await input.press("Enter");
      await page.waitForFunction((t) => window.lastRequest?.text === t, text);
    };
    await byName("Роман").first().waitFor();
    await clickAccess();
    await byName("Полный доступ").waitFor();
    await cards.nth(1).click();
    await byName("С подтверждением").waitFor();
    await cards.first().click();
    await byName("Полный доступ").waitFor();
    await page.reload();
    await byName("Полный доступ").waitFor();
    await send(
      "Добавь процент брака в отчёт по смене и проверь расчёт на Rust",
    );
    await page.locator(".change-heading").waitFor();
    assert(await page.evaluate(() => window.lastRequest.fullAccess));
    assert.equal(await page.locator(".patch").count(), 3);
    assert.equal(
      await page.locator(".change-heading .change-stats").textContent(),
      "+12−1",
    );
    await shot("edits");
    await page.locator(".patch summary").first().click();
    await page.locator(".patch-scroll").waitFor();
    assert.equal(
      await page.locator(".patch .minus i").first().innerText(),
      "7",
    );
    assert.equal(
      await page.locator(".patch .plus i:nth-child(2)").last().innerText(),
      "8",
    );
    assert(
      !(await page.locator(".patch-scroll").innerText()).includes("diff --git"),
    );
    await shot("patch");
    await byName("Переименовать").click();
    await page.getByLabel("Имя профиля").fill("Роман · Работа");
    await shot("rename");
    await byName("Сохранить").click();
    await byName("Роман · Работа").first().waitFor();
    await send("Ещё вопрос");
    assert.equal(await page.locator(".patch").count(), 3);
    await page
      .locator(".mode-switch")
      .getByText("Чат", { exact: true })
      .click();
    await access.waitFor({ state: "detached" });
    await page.evaluate(() => (window.lastRequest = undefined));
    await send("Ещё вопрос");
    assert.equal(
      await page.evaluate(() => window.lastRequest.fullAccess),
      false,
    );
    await page.reload();
    await byName("Роман · Работа").first().waitFor();
    await byName("Полный доступ").waitFor();
    await page.evaluate(() => (window.denySave = true));
    await access.click();
    await page.getByText(/Не удалось сохранить режим/).waitFor();
    await byName("Полный доступ").waitFor();
    await page.evaluate(() => (window.denySave = false));
    await access.click();
    await byName("С подтверждением").waitFor();
    await page.reload();
    await byName("С подтверждением").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Имена, изоляция профилей, перезапуск, отзыв доступа, чат и изменения проверены",
    );
  } finally {
    await browser.close();
  }
})();
