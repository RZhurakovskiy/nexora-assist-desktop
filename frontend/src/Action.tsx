import { tr, useLanguage, locale } from "./i18n";
import { memo, useMemo, useState } from "react";
import { ChevronRight, FileCode2, FileDiff, Files } from "lucide-react";
import { fromAnswer, type Change } from "./review/patch";
import "./changes.css";

const forms = new Intl.PluralRules("ru");

function Stats({ plus, minus }: { plus: number; minus: number }) {
  if (!plus && !minus) return null;
  return (
    <span className="change-stats">
      {plus > 0 && <span className="added">+{plus}</span>}
      {minus > 0 && <span className="removed">−{minus}</span>}
    </span>
  );
}

export const ChangeList = memo(function ChangeList({
  diff,
  actions,
  folder,
}: {
  diff?: string;
  actions?: string[];
  folder?: string;
}) {
  useLanguage();
  const files = useMemo(
    () => fromAnswer(diff, actions ?? [], folder),
    [diff, actions, folder],
  );
  const [expanded, expand] = useState(true);
  if (!files.length) return null;
  const form = forms.select(files.length);
  const title =
    locale() !== "ru"
      ? tr("Изменено файлов") + ": " + files.length
      : form === "one"
        ? tr("Изменён") + " " + files.length + (" " + tr("файл"))
        : form === "few"
          ? tr("Изменено") + " " + files.length + (" " + tr("файла"))
          : tr("Изменено") + " " + files.length + (" " + tr("файлов"));
  const total = files.reduce(
    (s, f) => ({ plus: s.plus + f.plus, minus: s.minus + f.minus }),
    { plus: 0, minus: 0 },
  );
  return (
    <div className="answer-changes">
      <button
        className="change-heading"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        <Files aria-hidden />
        <strong>{title}</strong>
        <Stats {...total} />
        <ChevronRight aria-hidden />
      </button>
      {expanded && (
        <div className="change-files">
          {files.map((f) => (
            <FilePatch key={f.path} file={f} />
          ))}
        </div>
      )}
    </div>
  );
});

function FilePatch({ file }: { file: Change }) {
  const [open, setOpen] = useState(false);
  const i = file.path.lastIndexOf("/") + 1;
  const Icon = /\.(?:[cm]?[jt]sx?|rs|go|css|html|py)$/i.test(file.path)
    ? FileCode2
    : FileDiff;
  return (
    <details
      className="patch"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary title={file.path}>
        <Icon aria-hidden />
        <span className="change-path">
          {i > 0 && <span>{file.path.slice(0, i)}</span>}
          <b>{file.path.slice(i)}</b>
        </span>
        <Stats {...file} />
        <ChevronRight aria-hidden />
      </summary>
      {open &&
        (file.patch.trim() ? (
          <Patch text={file.patch} />
        ) : (
          <p className="caption">{tr("Нет построчных данных.")}</p>
        ))}
    </details>
  );
}

const pageSize = 400;
function Patch({ text }: { text: string }) {
  const lines = useMemo(() => {
    const start = text.search(/^@@ /m);
    return text.slice(Math.max(start, 0)).trimEnd().split("\n");
  }, [text]);
  const [wrap, setWrap] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  let left = 1,
    right = 1;
  return (
    <>
      <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
        {wrap ? tr("В одну строку") : tr("Переносить строки")}
      </button>
      <div className="patch-scroll">
        <code style={{ whiteSpace: wrap ? "pre-wrap" : "pre" }}>
          {lines.slice(0, limit).map((line, i) => {
            const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
            if (header) {
              left = Number(header[1]);
              right = Number(header[2]);
            }
            const meta =
              header ||
              /^(--- |\+\+\+ |diff |index |(?:new|deleted) file mode |rename (?:from|to) |\\)/.test(
                line,
              );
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
            {tr("Показать ещё ·")} {limit} {tr("из")} {lines.length}
          </button>
        )}
      </div>
    </>
  );
}
