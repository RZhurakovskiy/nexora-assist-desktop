import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { testProfile } from "./test-profile.mjs";
import { zipSync, strToU8 } from "fflate";

const app = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
});
try {
  const page = await browser.newPage({
    locale: "ru-RU",
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  function mock() {
    const listeners = new Set();
    window.runtime.EventsOn = (_, fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };
    const a = window.go.codex.Accounts;
    a.Mode = async (id, _, project) => ({
      project,
      profileId: id,
      model: "test",
      messages: [],
    });
    window.lookups = [];
    a.Screenshot = async (_, path) => {
      window.lookups.push(path);
      if (path === "screenshots/not-yet.png" && !window.allowRetry) return "";
      const canvas = document.createElement("canvas");
      canvas.width = 98;
      canvas.height = 64;
      return canvas.toDataURL();
    };
    a.Start = async (_, req) => {
      window.request = req;
      let seq = 0;
      window.emit = (kind, text = "") => {
        seq++;
        listeners.forEach((f) => f({ ...req, kind, seq, text }));
      };
      if (req.text === "фото") {
        window.emit("delta", "![Пример](screenshots/sample-1.png)");
        return;
      }
      window.emit("delta", "OK");
      window.emit("completed");
    };
    a.Steer = async (_, task, text, images, files) =>
      (window.steered = { task, text, images, files });
  }
  await page.addInitScript({
    content: "(" + testProfile.toString() + ")();(" + mock.toString() + ")()",
  });
  await page.goto(app.resolvedUrls.local[0]);
  const input = page.locator(".composer textarea");
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const file = page.locator("input[type=file]");
  const chips = page.locator("footer .file-chip");
  const send = async (text) => {
    await input.fill(text);
    await input.press("Enter");
  };
  for (const project of [false, true]) {
    if (project) await btn("Nexora Code").click();
    await input.waitFor();
    await send("фото");
    const picture = page.locator(".reply-screenshot img").first();
    await picture.waitFor();
    assert.equal(
      await picture.evaluate((img) =>
        img.decode().then(() => img.naturalWidth),
      ),
      98,
    );
    assert(await page.locator(".stop").isVisible());
    const reads = await page.evaluate(
      () =>
        window.lookups.filter((n) => n === "screenshots/sample-1.png").length,
    );
    await picture.click();
    await btn("Исходный размер").click();
    await btn("Вписать в окно").waitFor();
    await btn("Закрыть просмотр").click();
    await page.evaluate(() =>
      window.emit("delta", "\n\nЕщё текст\n\n![Ещё](screenshots/not-yet.png)"),
    );
    await page.locator(".image-retry").waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          window.lookups.filter((n) => n === "screenshots/sample-1.png").length,
      ),
      reads,
    );
    await page.evaluate(() => (window.allowRetry = true));
    await page.locator(".image-retry").click();
    await page.locator(".reply-screenshot img").nth(1).waitFor();
    assert(await page.locator(".stop").isVisible());
    await file.setInputFiles({
      name: "notes.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Детали задачи"),
    });
    await chips.waitFor();
    await send("дополнение");
    await page.waitForFunction(
      () => window.steered?.files?.[0]?.text === "Детали задачи",
    );
    await page.evaluate(() => {
      window.emit("completed");
      window.allowRetry = false;
      window.steered = null;
    });
    await page.locator(".stop").waitFor({ state: "hidden" });
    console.log(
      project ? "Nexora Code" : "Chat",
      "streaming screenshot, zoom, retry and follow-up OK",
    );
  }
  const pdfPage = await browser.newPage();
  await pdfPage.setContent("<h1>Project brief</h1><p>Order 743</p>");
  const pdf = await pdfPage.pdf();
  await pdfPage.close();
  const xml = (name, parts) => ({
    name,
    mimeType: "application/zip",
    buffer: Buffer.from(
      zipSync(
        Object.fromEntries(
          Object.entries(parts).map(([k, v]) => [k, strToU8(v)]),
        ),
      ),
    ),
  });
  const files = [
    { name: "plan.pdf", mimeType: "application/pdf", buffer: pdf },
    xml("отчёт.docx", {
      "word/document.xml":
        '<w:document xmlns:w="urn:doc"><w:p><w:r><w:t>Проверка</w:t></w:r></w:p></w:document>',
    }),
    xml("data.xlsx", {
      "xl/sharedStrings.xml": "<sst><si><t>Revenue</t></si></sst>",
      "xl/worksheets/sheet1.xml":
        '<sheet><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>781</v></c></row></sheet>',
    }),
    xml("demo.pptx", {
      "ppt/slides/slide2.xml": "<slide><p><t>Hello</t></p></slide>",
      "ppt/slides/slide10.xml": "<slide><p><t>Again</t></p></slide>",
    }),
  ];
  await btn("Чат").click();
  const [dialog] = await Promise.all([
    page.waitForEvent("filechooser"),
    btn("Прикрепить файл").click(),
  ]);
  assert(dialog.isMultiple());
  await dialog.setFiles(files);
  await page.waitForFunction(() =>
    document.querySelector("footer .file-chip, .file-error"),
  );
  assert.equal(
    await chips.count(),
    4,
    await page.locator("footer").innerText(),
  );
  await chips.first().click();
  assert.match(await page.locator(".file-view pre").innerText(), /743/);
  await page.keyboard.press("Escape");
  await btn("Nexora Code").click();
  assert.equal(await chips.count(), 0);
  await btn("Чат").click();
  assert.equal(await chips.count(), 4);
  await btn("Отправить").click();
  await page.waitForFunction(() => window.request?.attachments?.length === 4);
  const result = await page.evaluate(() => window.request);
  assert(!result.project);
  assert.equal(result.text, "");
  assert.equal(result.attachments[1].text, "Проверка");
  assert.equal(result.attachments[2].text, "sheet1\nA1=Revenue\tB1=781");
  assert.equal(result.attachments[3].text, "Hello\nAgain");
  assert.equal(await page.locator(".user .file-chip").count(), 5);
  await btn("Nexora Code").click();
  await page.locator(".composer").evaluate((el) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(
      new File(["export const count = 42"], "count.ts", { type: "text/plain" }),
    );
    el.dispatchEvent(
      new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }),
    );
  });
  await chips.waitFor();
  await input.evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File(["текст"], "комментарий.txt", { type: "text/plain" }),
    );
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await chips.nth(1).waitFor();
  await btn("Убрать файл комментарий.txt").click();
  assert.equal(await chips.count(), 1);
  await send("Проверь");
  await page.waitForFunction(() => window.request?.text === "Проверь");
  const req = await page.evaluate(() => window.request);
  assert(req.project);
  assert.equal(req.attachments[0].text, "export const count = 42");
  await file.setInputFiles({
    name: "binary.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0, 5, 4, 0, 9]),
  });
  await page
    .locator(".file-error")
    .getByText(/binary.bin/)
    .waitFor();
  assert.equal(await chips.count(), 0);
  await file.setInputFiles({
    name: "large.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(131073, 65),
  });
  await page
    .locator(".file-error")
    .getByText(/128 КБ/)
    .waitFor();
  console.log(
    "PDF, DOCX, XLSX, PPTX, drag, paste, remove, errors and isolated drafts OK",
  );
  assert.deepEqual(errors, []);
  await page.close();
} finally {
  await browser.close();
  await app.close();
}
