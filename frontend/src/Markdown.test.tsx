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
