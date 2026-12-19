// Обрабатываем только содержимое выбранного файла, без загрузки внешних ссылок.
import { unzipSync } from "fflate";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

async function pdf(bytes: Uint8Array, limit: number) {
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
  GlobalWorkerOptions.workerSrc = worker;
  const task = getDocument({
    data: bytes,
    disableFontFace: true,
    useSystemFonts: true,
    disableAutoFetch: true,
  });
  const lines: string[] = [];
  let length = 0;
  try {
    const doc = await task.promise;
    for (let i = 1; i <= doc.numPages && length <= limit; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const line = content.items
        .map((item) =>
          "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
        )
        .join("");
      lines.push(line);
      length += line.length;
      page.cleanup();
    }
    return lines.join("\n");
  } finally {
    await task.destroy();
  }
}

function parse(data: Uint8Array) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error();
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw Error();
  return doc;
}
const tags = (node: Document | Element, tag: string) =>
  Array.from(node.getElementsByTagNameNS("*", tag));
const value = (node: Element) =>
  tags(node, "t")
    .map((t) => t.textContent)
    .join("");

export async function extract(
  data: Uint8Array,
  extension: string,
  limit: number,
): Promise<string> {
  if (extension === "pdf") return pdf(data, limit);
  const wanted =
    extension === "xlsx"
      ? /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/
      : extension === "pptx"
        ? /^ppt\/slides\/slide\d+\.xml$/
        : /^word\/document\.xml$/;
  let budget = 16 << 20;
  const parts = unzipSync(data, {
    filter: (entry) => {
      if (!wanted.test(entry.name)) return false;
      budget -= entry.originalSize;
      if (budget < 0) throw Error();
      return true;
    },
  });
  const shared = parts["xl/sharedStrings.xml"];
  const strings = shared ? tags(parse(shared), "si").map(value) : [];
  const lines: string[] = [];
  let length = 0;
  for (const path of Object.keys(parts).sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  )) {
    if (path === "xl/sharedStrings.xml") continue;
    const doc = parse(parts[path]);
    if (extension === "xlsx") {
      lines.push(path.split("/").pop()!.replace(".xml", ""));
      for (const row of tags(doc, "row")) {
        const cells: string[] = [];
        for (const cell of tags(row, "c")) {
          const raw = tags(cell, "v")[0]?.textContent ?? "";
          const kind = cell.getAttribute("t");
          const val =
            kind === "s"
              ? (strings[Number(raw)] ?? "")
              : kind === "inlineStr"
                ? value(cell)
                : raw;
          const label = cell.getAttribute("r");
          cells.push(label ? label + "=" + val : val);
          length += val.length;
          if (length > limit) return lines.join("\n") + cells.join("\t");
        }
        lines.push(cells.join("\t"));
      }
    } else {
      for (const p of tags(doc, "p")) {
        const line = value(p);
        if (line) lines.push(line);
        length += line.length;
        if (length > limit) return lines.join("\n");
      }
    }
  }
  return lines.join("\n");
}
