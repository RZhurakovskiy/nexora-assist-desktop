import { memo, type ReactNode } from "react";
import { common, createLowlight } from "lowlight";
import { linesOf, type Line } from "./patch";

const syntax = createLowlight(common);
const aliases: Record<string, string> = {
  tsx: "typescript",
  jsx: "javascript",
  kt: "kotlin",
  vue: "xml",
  html: "xml",
  scss: "css",
  mjs: "javascript",
  rs: "rust",
};
function tokens(line: Line, lang: string) {
  let offset = 0;
  function paint(text: string) {
    const start = offset;
    offset += text.length;
    if (!line.marks?.length) return text;
    const parts: ReactNode[] = [];
    let pos = 0;
    for (const [a, b] of line.marks) {
      if (b <= start || a >= offset) continue;
      const from = Math.max(0, a - start),
        to = Math.min(text.length, b - start);
      parts.push(
        text.slice(pos, from),
        <mark key={a}>{text.slice(from, to)}</mark>,
      );
      pos = to;
    }
    parts.push(text.slice(pos));
    return parts;
  }
  if (!syntax.registered(lang) || line.text.length > 1000)
    return paint(line.text);
  type Node = ReturnType<typeof syntax.highlight>["children"][number];
  function render(n: Node, i: number): ReactNode {
    if (n.type === "text") return paint(n.value);
    if (n.type !== "element") return null;
    const classes = n.properties.className;
    return (
      <span key={i} className={Array.isArray(classes) ? classes.join(" ") : ""}>
        {n.children.map(render)}
      </span>
    );
  }
  return syntax.highlight(lang, line.text).children.map(render);
}
export const Code = memo(function Code({
  hunk,
  split,
  path,
}: {
  hunk: string;
  split: boolean;
  path: string;
}) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const lang = aliases[ext] ?? ext;
  const rows = linesOf(hunk, split);
  function cell(line?: Line, side = 0) {
    return (
      <div className={"rv-cell " + (line?.kind ?? "blank")}>
        {(!split || side === 0) && <i>{line?.left}</i>}
        {(!split || side === 1) && <i>{line?.right}</i>}
        <b>{line?.kind === "add" ? "+" : line?.kind === "del" ? "−" : ""}</b>
        <code>{line && tokens(line, rows.length > 600 ? "" : lang)}</code>
      </div>
    );
  }
  return rows.map(([l, r], i) => (
    <div className="rv-line" key={i}>
      {cell(l)}
      {split && cell(r, 1)}
    </div>
  ));
});
