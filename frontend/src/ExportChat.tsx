import { tr } from "./i18n";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, FileText, FileJson, X } from "lucide-react";
import { useState } from "react";
import { forProfile, type Connection } from "./stream";
import type { Thread } from "./store";
import type { Message } from "./shared/contracts";

type Format = "txt" | "json";

export async function transcript(
  thread: Pick<Thread, "profileId" | "cursor" | "messages" | "id">,
  older?: (
    id: number,
    cursor: string,
  ) => Promise<Pick<Connection, "profileId" | "messages" | "nextCursor">>,
) {
  const pages = [thread.messages];
  const seen = new Set<string>();
  let cursor = thread.cursor;
  while (cursor) {
    if (!older || seen.has(cursor)) throw Error();
    seen.add(cursor);
    const page = await older(thread.id, cursor);
    if (page.profileId !== thread.profileId) throw Error();
    pages.push(page.messages);
    cursor = page.nextCursor;
  }
  return pages.reverse().flat();
}

export function serialize(messages: Message[], format: Format) {
  const entries = messages.map(
    ({ role, text, images, attachments, limitError }) => ({
      role,
      text: limitError ? [text, limitError].filter(Boolean).join("\n\n") : text,
      ...(attachments?.length
        ? { files: attachments.map((file) => file.name) }
        : {}),
      ...(images?.length ? { imageCount: images.length } : {}),
    }),
  );
  if (format === "json") return JSON.stringify({ messages: entries }, null, 2);
  return (
    entries
      .map(({ role, text, imageCount, files }) =>
        [
          role === "user" ? tr("Вы") : "Nexora Assistant",
          text,
          files?.map((name) => "[" + name + "]").join("\n"),
          imageCount ? tr("[Изображений:") + " " + imageCount + "]" : "",
        ]
          .filter(Boolean)
          .join("\n"),
      )
      .join("\n\n") + "\n"
  );
}

export function ExportChat({
  thread,
  disabled,
  cover,
}: {
  thread: Thread;
  disabled: boolean;
  cover: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState(false);
  function change(value: boolean) {
    setOpen(value);
    cover(value);
    warn(false);
  }
  async function save(format: Format) {
    wait(true);
    warn(false);
    try {
      const messages = await transcript(
        thread,
        forProfile(thread.profileId)?.Older,
      );
      const files = window.go?.main?.ChatFiles;
      if (!files) throw Error();
      if (await files.Save(format, serialize(messages, format))) change(false);
    } catch {
      warn(true);
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (!busy) change(v);
      }}
    >
      <Dialog.Trigger
        className="icon"
        aria-label={tr("Скачать чат")}
        title={tr("Скачать чат")}
        disabled={disabled}
      >
        <Download />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <Dialog.Content className="modal export-chat">
          <Dialog.Title className="text-xl font-semibold">
            {tr("Скачать чат")}
          </Dialog.Title>
          <Dialog.Description className="caption mt-2 mb-4">
            {tr("Все сообщения этой беседы, без файлов и вывода терминала.")}
          </Dialog.Description>
          <button
            className="row"
            disabled={busy}
            onClick={() => void save("txt")}
          >
            <FileText />
            {tr("TXT · Текст переписки")}
          </button>
          <button
            className="row"
            disabled={busy}
            onClick={() => void save("json")}
          >
            <FileJson />
            {tr("JSON · Структура сообщений")}
          </button>
          {busy && <p role="status">{tr("Подготовка файла…")}</p>}
          {error && (
            <p role="alert">
              {tr("Не удалось сохранить переписку. Повторите попытку.")}
            </p>
          )}
          <Dialog.Close
            className="icon absolute top-4 right-4"
            aria-label={tr("Закрыть")}
            disabled={busy}
          >
            <X />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
