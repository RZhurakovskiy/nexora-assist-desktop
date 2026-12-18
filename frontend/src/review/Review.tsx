import { tr } from "../i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Columns2,
  Rows2,
  FileCode2,
  FileJson,
  FileText,
  FolderOpen,
  GitCompareArrows,
  RefreshCw,
  RotateCcw,
  WrapText,
  X,
  CheckCheck,
  PanelLeft,
  FileType2,
  Braces,
  LoaderCircle,
} from "lucide-react";
import type { Thread } from "../store";
import { Code } from "./Code";
import { fromAnswer, summarize, type Change, type ReviewFile } from "./patch";

function Icon({ path }: { path: string }) {
  const ext = path.split(".").pop()?.toLowerCase();
  const Glyph =
    ext === "json"
      ? FileJson
      : ext === "css"
        ? Braces
        : ext === "md"
          ? FileText
          : ext === "ts" || ext === "tsx"
            ? FileType2
            : FileCode2;
  return <Glyph data-ext={ext} aria-hidden />;
}
function Stats({ plus, minus }: { plus: number; minus: number }) {
  return (
    <span className="rv-stats">
      <span>+{plus}</span>
      <span>−{minus}</span>
    </span>
  );
}
function Tree({
  files,
  current,
  choose,
  level = 0,
}: {
  files: Change[];
  current: string;
  choose: (f: Change) => void;
  level?: number;
}) {
  const dirs = new Map<string, Change[]>(),
    leaves: Change[] = [];
  for (const file of files) {
    const parts = file.path.split("/");
    if (parts.length <= level + 1 || level >= 30) leaves.push(file);
    else {
      const name = parts[level];
      if (!dirs.has(name)) dirs.set(name, []);
      dirs.get(name)!.push(file);
    }
  }
  return (
    <>
      {[...dirs].map(([name, group]) => (
        <details open key={name}>
          <summary>
            <ChevronRight />
            <FolderOpen />
            {name}
          </summary>
          <Tree
            files={group}
            level={level + 1}
            current={current}
            choose={choose}
          />
        </details>
      ))}
      {leaves.map((f) => (
        <button
          key={f.path}
          title={f.path}
          aria-current={f.path === current}
          onClick={() => choose(f)}
        >
          <Icon path={f.path} />
          <span className="truncate">{f.path.split("/").pop()}</span>
          <Stats {...f} />
        </button>
      ))}
    </>
  );
}
type Undo = { file: Change; index: number };
export default function Review({
  thread,
  busy,
}: {
  thread: Thread;
  busy: boolean;
}) {
  const api = window.go!.codex!.Accounts!;
  const owner = thread.profileId;
  const [answer, setAnswer] = useState(false);
  const [project, setProject] = useState<ReviewFile[]>([]);
  const [error, warn] = useState("");
  const [loading, load] = useState(true);
  const [revision, reload] = useState(0);
  const [choice, select] = useState("");
  const [index, focus] = useState(0);
  const [split, divide] = useState(() => innerWidth >= 1150);
  const [wrap, fold] = useState(true);
  const [tree, show] = useState(true);
  const [confirm, ask] = useState<Undo>();
  const [saving, save] = useState(false);
  const [notice, notify] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const target = useRef<number | null>(null);
  const { diff, actions } = thread.messages.at(-1) ?? {};
  const folder = thread.detected?.pending
    ? thread.detected.folder
    : thread.folder;
  const last = useMemo(
    () => fromAnswer(diff, actions ?? [], folder),
    [diff, actions, folder],
  );
  const fresh =
    thread.detected?.task === thread.task?.id &&
    !!thread.detected &&
    !thread.detected.defaultFolder;
  const snapshot = answer && fresh && !last.length;
  const files = useMemo(
    () => (answer && !snapshot ? last : project.map(summarize)),
    [answer, last, project, snapshot],
  );
  const file = files.find((f) => f.path === choice) ?? files[0];
  const active = Math.min(index, Math.max(0, (file?.hunks.length ?? 1) - 1));
  const changes = files.flatMap((f) =>
    f.hunks.map((_, n) => ({ file: f, index: n })),
  );
  const pos = changes.findIndex((i) => i.file === file && i.index === active);
  const total = files.reduce(
    (s, f) => ({ plus: s.plus + f.plus, minus: s.minus + f.minus }),
    { plus: 0, minus: 0 },
  );
  useEffect(() => {
    if ((answer && !snapshot) || confirm) return;
    let closed = false,
      timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const list = await api.ProjectChanges(owner);
        if (closed) return;
        setProject((prev) =>
          prev.length === list.length &&
          list.every(
            (v, i) =>
              v.path === prev[i].path &&
              v.version === prev[i].version &&
              v.patch === prev[i].patch &&
              v.note === prev[i].note,
          )
            ? prev
            : list,
        );
        warn("");
      } catch (e) {
        if (!closed) {
          warn(tr(String(e)));
          setProject([]);
        }
      } finally {
        if (!closed) {
          load(false);
          if (busy) timer = setTimeout(read, 2500);
        }
      }
    }
    void read();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [api, owner, revision, busy, answer, confirm, folder, snapshot]);
  useEffect(() => {
    const node = scroll.current;
    if (!node) return;
    if (target.current !== null) {
      node
        .querySelectorAll<HTMLElement>(".rv-hunk")
        [target.current]?.scrollIntoView({ block: "start" });
      target.current = null;
    } else node.scrollTop = 0;
  }, [file?.path, answer, index]);
  function choose(f: Change, n = 0) {
    target.current = n;
    select(f.path);
    focus(n);
    notify("");
    if (f === file && n === index) {
      scroll.current
        ?.querySelectorAll<HTMLElement>(".rv-hunk")
        [n]?.scrollIntoView({ block: "start" });
      target.current = null;
    }
  }
  function step(delta: number) {
    const item = changes[(pos + delta + changes.length) % changes.length];
    if (item) choose(item.file, item.index);
  }
  function source(v: boolean) {
    if (answer === v) return;
    setAnswer(v);
    select("");
    focus(0);
    notify("");
    load(!v);
    warn("");
  }
  function askUndo(n: number) {
    notify("");
    ask({ file, index: n });
  }
  async function undo() {
    if (!confirm?.file.version || busy || saving) return;
    save(true);
    try {
      await api.UndoChange(owner, confirm.file.version, confirm.index, true);
      notify(
        confirm.index < 0
          ? tr("Изменения файла отменены")
          : tr("Изменения участка отменены"),
      );
    } catch (e) {
      notify(String(e));
    } finally {
      load(true);
      ask(undefined);
      save(false);
    }
  }

  const large =
    file &&
    (file.patch.length > 512000 ||
      file.hunks.length > 500 ||
      file.plus + file.minus > 3500);
  const canUndo = !answer && !!file?.version && !busy && !loading && !large;
  return (
    <>
      <div className="rv-top">
        <GitCompareArrows />
        <strong>{tr("Изменения")}</strong>
        <Stats {...total} />
        <div className="rv-switch">
          <button aria-pressed={!answer} onClick={() => source(false)}>
            {tr("Весь проект")}
          </button>
          <button aria-pressed={answer} onClick={() => source(true)}>
            {tr("Последний ответ")}
          </button>
        </div>
        {!answer && (
          <button
            className="icon"
            title={tr("Обновить изменения")}
            disabled={loading}
            onClick={() => {
              load(true);
              reload((x) => x + 1);
              notify("");
            }}
          >
            <RefreshCw className={loading ? "motion-safe:animate-spin" : ""} />
          </button>
        )}
        <Dialog.Close className="icon" aria-label={tr("Закрыть изменения")}>
          <X />
        </Dialog.Close>
      </div>
      <div className="rv-body">
        {tree && (
          <div className="rv-rail">
            <div className="rv-label">
              {tr("Файлы")} <span>{files.length}</span>
            </div>
            <div className="rv-tree">
              <Tree files={files} current={file?.path} choose={choose} />
            </div>
            <div className="rv-source">
              {busy ? (
                <>
                  <LoaderCircle className="motion-safe:animate-spin" />{" "}
                  {tr("Обновляется")}
                </>
              ) : answer ? (
                tr("Изменения Nexora Code")
              ) : project[0]?.local ? (
                tr("Снимок папки без Git")
              ) : (
                tr("Git · Рабочая папка")
              )}
            </div>
          </div>
        )}
        <div className="rv-work">
          <div className="rv-tools">
            <button
              className="icon"
              title={tr("Дерево файлов")}
              aria-pressed={tree}
              onClick={() => show(!tree)}
            >
              <PanelLeft />
            </button>
            {file && (
              <>
                <Icon path={file.path} />
                <strong title={file.path} className="truncate">
                  {file.path}
                </strong>
              </>
            )}
            <div className="rv-switch">
              <button
                title={tr("Построчно")}
                aria-pressed={!split}
                onClick={() => divide(false)}
              >
                <Rows2 />
                {tr("Построчно")}
              </button>
              <button
                title={tr("Рядом")}
                aria-pressed={split}
                onClick={() => divide(true)}
              >
                <Columns2 />
                {tr("Рядом")}
              </button>
            </div>
            <button
              className="icon"
              title={tr("Перенос строк")}
              aria-pressed={wrap}
              onClick={() => fold(!wrap)}
            >
              <WrapText />
            </button>
          </div>
          {!file ? (
            <div className="rv-empty" role="status">
              {loading ? (
                <LoaderCircle className="motion-safe:animate-spin" />
              ) : error ? (
                <GitCompareArrows />
              ) : (
                <CheckCheck />
              )}
              {loading
                ? tr("Читаем изменения…")
                : error ||
                  notice ||
                  (answer
                    ? tr("В последнем ответе нет правок")
                    : tr("В проекте нет изменений"))}
            </div>
          ) : (
            <>
              {split && (
                <div className="rv-columns">
                  <span>{tr("Было")}</span>
                  <span>{tr("Стало")}</span>
                </div>
              )}
              <div
                ref={scroll}
                className="rv-scroll"
                data-split={split}
                data-wrap={wrap}
              >
                {!file.hunks.length || large ? (
                  <div className="rv-empty">
                    {large
                      ? tr("Файл слишком большой для просмотра")
                      : file.note || tr("Нет текстовых изменений")}
                  </div>
                ) : (
                  file.hunks.map((h, n) => (
                    <div className="rv-hunk" key={n}>
                      <div className="rv-range">
                        <span className="truncate">
                          @@ {h.split("\n", 1)[0]}
                        </span>
                        {canUndo && (
                          <button onClick={() => askUndo(n)}>
                            <RotateCcw />
                            {tr("Откатить участок")}
                          </button>
                        )}
                      </div>
                      <div className="rv-code">
                        <Code hunk={h} path={file.path} split={split} />
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="rv-foot">
                <button
                  className="icon"
                  title={tr("Предыдущий участок")}
                  disabled={!changes.length}
                  onClick={() => step(-1)}
                >
                  <ChevronUp />
                </button>
                <span>
                  {pos < 0
                    ? tr("Нет участков")
                    : tr("Участок") +
                      " " +
                      (pos + 1) +
                      (" " + tr("из") + " ") +
                      changes.length}
                </span>
                <button
                  className="icon"
                  title={tr("Следующий участок")}
                  disabled={!changes.length}
                  onClick={() => step(1)}
                >
                  <ChevronDown />
                </button>
                <span
                  className="truncate"
                  role="status"
                  title={notice || file.note}
                >
                  {notice ||
                    (answer
                      ? project[0]?.local
                        ? tr("Снимок папки без Git")
                        : tr("Для отката откройте «Весь проект»")
                      : busy
                        ? tr("Откат доступен после ответа")
                        : file.note)}
                </span>
                {!answer && (
                  <button disabled={!canUndo} onClick={() => askUndo(-1)}>
                    <RotateCcw />
                    {tr("Откатить файл")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <Dialog.Root
        open={!!confirm}
        onOpenChange={(v) => {
          if (!v && !saving) ask(undefined);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/50 z-40" />
          <Dialog.Content className="modal z-50">
            <Dialog.Title className="text-xl font-semibold">
              {confirm?.index === -1
                ? tr("Откатить весь файл?")
                : tr("Откатить участок") +
                  " " +
                  ((confirm?.index ?? 0) + 1) +
                  "?"}
            </Dialog.Title>
            <Dialog.Description className="my-4 wrap-anywhere">
              {confirm?.file.path}
              <br />
              {tr(
                "Выбранные изменения в рабочей папке будут потеряны. Это может затронуть и ваши правки.",
              )}
            </Dialog.Description>
            <div className="flex justify-end gap-3">
              <Dialog.Close className="px-3 py-2" disabled={saving}>
                {tr("Отмена")}
              </Dialog.Close>
              <button
                className="px-3 py-2 bg-red-700 text-white rounded-lg"
                disabled={saving || busy}
                onClick={() => void undo()}
              >
                {tr("Подтвердить откат")}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
