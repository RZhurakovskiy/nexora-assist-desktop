import { tr } from "./i18n";
import * as Dialog from "@radix-ui/react-dialog";
import { lazy, Suspense, useState, useEffect, useRef } from "react";
import {
  BookOpen,
  ChevronRight,
  CodeXml,
  ExternalLink,
  FileText,
  X,
} from "lucide-react";
import { CopyMessage } from "./CopyMessage";
import type { DocumentRef } from "./shared/contracts";
import "./documents.css";

const Formatted = lazy(async () => ({
  default: (await import("./Markdown")).RichText,
}));

export function DocumentButton({
  owner,
  file,
}: {
  owner: string;
  file?: DocumentRef;
}) {
  const [selected, select] = useState<DocumentRef>();
  const [picking, setPicking] = useState(false);
  const [failed, fail] = useState(false);
  async function open() {
    if (file) {
      select(file);
      return;
    }
    setPicking(true);
    fail(false);
    try {
      const doc = await window.go?.codex?.Accounts?.PickDocument(owner);
      if (doc) select(doc);
    } catch {
      fail(true);
    } finally {
      setPicking(false);
    }
  }
  const title = file
    ? tr("Открыть в Nexora ·") + " " + file.name
    : tr("Открыть Markdown или TXT");
  return (
    <Dialog.Root
      open={!!selected}
      onOpenChange={(value) => {
        if (!value) select(undefined);
      }}
    >
      <Dialog.Trigger asChild>
        <button
          className={file ? "document-card" : "icon"}
          type="button"
          disabled={picking}
          title={title}
          aria-label={title}
          onClick={(event) => {
            event.preventDefault();
            void open();
          }}
        >
          <FileText aria-hidden />
          {file && (
            <>
              <span className="min-w-0 flex-1">
                <strong>{file.name}</strong>
                <span className="document-path">{file.path}</span>
              </span>
              <ChevronRight aria-hidden />
            </>
          )}
        </button>
      </Dialog.Trigger>
      {failed && <span role="alert">{tr("Не удалось выбрать документ")}</span>}
      {selected && (
        <Dialog.Portal>
          <Dialog.Overlay className="scrim fixed inset-0 z-40" />
          <Reader file={selected} owner={owner} />
        </Dialog.Portal>
      )}
    </Dialog.Root>
  );
}

function Reader({ owner, file }: { owner: string; file: DocumentRef }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const [editorError, editorFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const markdown = /\.(md|markdown)$/i.test(file.name);
  const [source, showSource] = useState(!markdown);
  const viewport = useRef<HTMLDivElement>(null);
  const positions = useRef([0, 0]);
  const accounts = window.go!.codex!.Accounts!;
  useEffect(() => {
    let active = true;
    accounts
      .ReadDocument(owner, file.id)
      .then((value) => {
        if (active) setText(value);
      })
      .catch((reason) => {
        if (active)
          setError(
            typeof reason === "string"
              ? reason
              : tr("Не удалось прочитать файл. Выберите его заново."),
          );
      });
    return () => {
      active = false;
    };
  }, [accounts, owner, file.id]);
  async function editor() {
    setOpening(true);
    editorFailed(false);
    try {
      await accounts.OpenDocumentWith(owner, file.id);
    } catch {
      editorFailed(true);
    } finally {
      setOpening(false);
    }
  }
  function mode(next: boolean) {
    if (next === source) return;
    positions.current[Number(source)] = viewport.current?.scrollTop ?? 0;
    showSource(next);
  }
  useEffect(() => {
    if (viewport.current)
      viewport.current.scrollTop = positions.current[Number(source)];
  }, [source]);
  return (
    <Dialog.Content className="document-reader">
      <div className="document-title">
        <FileText aria-hidden />
        <div className="min-w-0 flex-1">
          <Dialog.Title className="truncate font-semibold">
            {file.name}
          </Dialog.Title>
          <Dialog.Description className="document-path">
            {file.path}
          </Dialog.Description>
        </div>
        <CopyMessage text={file.path} label={tr("Копировать путь")} />
        <Dialog.Close className="icon" aria-label={tr("Закрыть документ")}>
          <X />
        </Dialog.Close>
      </div>
      <div className="document-tools">
        {markdown && (
          <div role="group" aria-label={tr("Вид документа")}>
            <button aria-pressed={!source} onClick={() => mode(false)}>
              <BookOpen />
              {tr("Просмотр")}
            </button>
            <button aria-pressed={source} onClick={() => mode(true)}>
              <CodeXml />
              {tr("Исходный текст")}
            </button>
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          {text && (
            <CopyMessage text={text} label={tr("Копировать текст файла")} />
          )}
          <button
            className="editor-button"
            disabled={opening}
            onClick={() => void editor()}
            title={tr("Открыть с помощью…")}
            aria-label={tr("Открыть с помощью…")}
          >
            <ExternalLink />
            <span>{tr("Открыть с помощью…")}</span>
          </button>
        </div>
      </div>
      {editorError && (
        <p className="p-3" role="alert">
          {tr(
            "Не удалось открыть список приложений. Проверьте, доступен ли файл.",
          )}
        </p>
      )}
      <div
        className="document-scroll"
        ref={viewport}
        tabIndex={0}
        role="region"
        aria-label={tr("Содержимое файла")}
      >
        {error ? (
          <p role="alert">{error}</p>
        ) : text === undefined ? (
          <p role="status">{tr("Открываем файл…")}</p>
        ) : !text ? (
          <p>{tr("Файл пуст")}</p>
        ) : source ? (
          <pre className="document-source">{text}</pre>
        ) : (
          <Suspense fallback={<p role="status">{tr("Готовим просмотр…")}</p>}>
            <Formatted document text={text} />
          </Suspense>
        )}
      </div>
    </Dialog.Content>
  );
}
