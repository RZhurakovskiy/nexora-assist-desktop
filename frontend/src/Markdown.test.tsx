import { test, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RichText } from "./Markdown";
test("код, таблица и внешнее изображение без HTML", () => {
  const html = renderToStaticMarkup(
    <RichText
      text={
        "~~~js\nconst x=1\n~~~\n\n| x |\n|---|\n| y |\n\n<script>alert(1)</script>\n\n![внешнее](https://example.org/a.png)"
      }
    />,
  );
  expect(html).toContain("hljs-keyword");
  expect(html).toContain("<table");
  expect(html).toContain('href="https://example.org/a.png"');
  expect(html).not.toMatch(/<img|<script/);
});

test("снимки из Markdown, ссылок и путей Windows не загружаются напрямую в WebView", () => {
  const text = [
    "![Окно](./screenshots/nexora-home.png)",
    "[Сайт](<C:\\Папка проекта\\screenshots\\шапка_01.png>)",
    "![Светлая](file:///C:/test/screenshots/hero%20header.jpg)",
    "screenshots/название.jpeg",
    "![Лишний](screenshots/fifth.png)",
  ].join("\n\n");
  const html = renderToStaticMarkup(<RichText text={text} />);
  expect(html.match(/reply-screenshot/g)).toHaveLength(4);
  expect(html).not.toMatch(/file:|<img|href=|src=/);
  expect(renderToStaticMarkup(<RichText document text={text} />)).not.toContain(
    "reply-screenshot",
  );
});
test("ссылки за пределами screenshots и фрагменты кода не запрашивают локальные файлы", () => {
  const text = [
    "![Выход](screenshots/%2e%2e/screenshots/secret.png)",
    "![Адрес](https://example.org/screenshots/a.png)",
    "![Личный](file:///C:/Users/test/Pictures/secret.png)",
    "![Сеть](//host/screenshots/image.png)",
    "~~~md\n![Код](screenshots/nexora-code.png)\n~~~",
  ].join("\n\n");
  const html = renderToStaticMarkup(<RichText text={text} />);
  expect(html).not.toMatch(/reply-screenshot|<img|file:/);
});
