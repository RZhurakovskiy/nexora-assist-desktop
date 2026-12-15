import * as Dialog from "@radix-ui/react-dialog";
import { Archive, Ellipsis, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useChat, type Thread } from "./store";
import { codexError } from "./stream";

export function ThreadActions({
  thread,
  disabled,
  cover,
}: {
  thread: Thread;
  disabled: boolean;
  cover: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, ask] = useState(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const title = thread.messages[0]?.text || "Новый чат";
  function change(v: boolean) {
    setOpen(v);
    cover(v);
    warn("");
    ask(false);
  }
  async function apply(action: "archive" | "delete") {
    if (busy || disabled || (action === "delete" && !confirm)) return;
    wait(true);
    try {
      const accounts = window.go!.codex!.Accounts!;
      const ids = await accounts.ChangeOpenThread(
        thread.profileId,
        thread.id,
        action,
        confirm,
      );
      change(false);
      useChat.getState().remove(ids);
    } catch (e) {
      warn(codexError(e));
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
        className="icon thread-menu"
        disabled={disabled}
        title="Действия с беседой"
        aria-label={"Действия с беседой " + title.slice(0, 60)}
      >
        <Ellipsis />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <Dialog.Content className="modal thread-actions">
          <Dialog.Title className="text-xl font-semibold">
            {confirm ? "Удалить беседу?" : "Действия с беседой"}
          </Dialog.Title>
          <Dialog.Description className="caption my-3 line-clamp-2 wrap-anywhere">
            {title}
          </Dialog.Description>
          {confirm ? (
            <>
              <p className="mb-3">
                Восстановить переписку после удаления нельзя.
              </p>
              <button
                className="row"
                disabled={busy}
                onClick={() => ask(false)}
              >
                Отмена
              </button>
            </>
          ) : (
            <button
              className="row"
              disabled={busy}
              onClick={() => void apply("archive")}
            >
              <Archive />В архив
            </button>
          )}
          <button
            className="row danger"
            disabled={busy}
            onClick={() => (confirm ? void apply("delete") : ask(true))}
          >
            <Trash2 />
            {confirm ? "Подтвердить удаление" : "Удалить"}
          </button>
          {busy && <p role="status">Сохраняем изменения…</p>}
          {error && <p role="alert">{error}</p>}
          <Dialog.Close
            className="icon absolute top-4 right-4"
            aria-label="Закрыть"
            disabled={busy}
          >
            <X />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
