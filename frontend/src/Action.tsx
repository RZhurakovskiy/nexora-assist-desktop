import { memo, useState } from "react";

export const Action = memo(function Action({
  text,
  initiallyOpen,
}: {
  text: string;
  initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  if (text.startsWith("Команда · "))
    return (
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap">{text}</pre>
    );
  const [file, ...lines] = text.trimEnd().split("\n");
  const count = (sign: string) =>
    lines.filter(
      (line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3) + " "),
    ).length;
  return (
    <details
      className="patch"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {file} <b className="plus">+{count("+")}</b>{" "}
        <b className="minus">−{count("-")}</b>
      </summary>
      {open && <Patch lines={lines} />}
    </details>
  );
});

const pageSize = 400;
function Patch({ lines }: { lines: string[] }) {
  const [wrap, setWrap] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  let left = 1,
    right = 1;
  return (
    <>
      <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
        {wrap ? "В одну строку" : "Переносить строки"}
      </button>
      <div className="patch-scroll">
        <code style={{ whiteSpace: wrap ? "pre-wrap" : "pre" }}>
          {lines.slice(0, limit).map((line, i) => {
            const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
            if (header) {
              left = Number(header[1]);
              right = Number(header[2]);
            }
            const meta = header || /^(--- |\+\+\+ |diff |index |\\)/.test(line);
            const kind = meta
              ? "meta"
              : line.startsWith("+")
                ? "plus"
                : line.startsWith("-")
                  ? "minus"
                  : "";
            return (
              <span key={i} className={kind}>
                <i>{!meta && kind !== "plus" && left++}</i>
                <i>{!meta && kind !== "minus" && right++}</i>
                <span>{line}</span>
              </span>
            );
          })}
        </code>
        {limit < lines.length && (
          <button onClick={() => setLimit(limit + pageSize)}>
            Показать ещё · {limit} из {lines.length}
          </button>
        )}
      </div>
    </>
  );
}
