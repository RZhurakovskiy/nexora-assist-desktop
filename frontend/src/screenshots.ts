import type { Element, Root } from "hast";

// Адрес проверяется повторно в Go относительно рабочей папки профиля.
function localScreenshot(raw: string) {
  let path: string;
  try {
    path = decodeURIComponent(raw).replaceAll("\\", "/");
  } catch {
    return;
  }
  if (/^file:\/\/\//i.test(path)) path = path.slice(7);
  if (/^\/[a-z]:\//i.test(path)) path = path.slice(1);
  if (path.startsWith("//") || /(^|\/)\.\.(\/|$)/.test(path)) return;
  if (
    !/^(?:\.\/|(?:[a-z]:)?\/(?:[^/]+\/)*)?screenshots\/[^/:?#]+\.(?:png|jpe?g)$/i.test(
      path,
    )
  )
    return;
  return path;
}

function caption(node: Element): string {
  return node.children
    .map((child) =>
      child.type === "text"
        ? child.value
        : child.type === "element"
          ? caption(child)
          : "",
    )
    .join("");
}

// Разбираем узлы Markdown до фильтрации URL. Локальный путь не попадает в src или href WebView.
export function screenshotLinks() {
  return (root: Root) => {
    let count = 0;
    function visit(node: Element) {
      if (["pre", "code"].includes(node.tagName)) return;
      const image = node.tagName === "img";
      const link = node.tagName === "a";
      const plain =
        node.tagName === "p" &&
        node.children.length === 1 &&
        node.children[0].type === "text";
      const raw = image
        ? node.properties.src
        : link
          ? node.properties.href
          : plain
            ? caption(node).trim()
            : undefined;
      const path =
        typeof raw === "string" && raw.length <= 12288
          ? localScreenshot(raw)
          : undefined;
      if (path && count < 4) {
        count++;
        const alt = image
          ? String(node.properties.alt ?? "")
          : link
            ? caption(node)
            : "";
        node.tagName = "img";
        node.properties = { alt, "data-nexora-screenshot": path };
        node.children = [];
        return;
      }
      if (!image && !link)
        for (const child of node.children)
          if (child.type === "element") visit(child);
    }
    for (const node of root.children) if (node.type === "element") visit(node);
  };
}
