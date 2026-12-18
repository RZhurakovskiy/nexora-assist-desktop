import { tr } from "./i18n";
import * as Popover from "@radix-ui/react-popover";
import { Archive, Ellipsis, Trash2 } from "lucide-react";
import { useState } from "react";
import { useChat, type Thread } from "./store";
import { codexError } from "./stream";
import { claudeAPI, isClaude } from "./claude";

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
  const title = thread.messages[0]?.text || tr("Новый чат");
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
      const ids = isClaude(thread.profileId)
        ? await claudeAPI()!.Change(
            thread.profileId,
            "",
            thread.id,
            action,
            confirm,
          )
        : await accounts.ChangeOpenThread(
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
    <Popover.Root
      open={open}
      onOpenChange={(v) => {
        if (!busy) change(v);
      }}
    >
      <Popover.Trigger
        className="icon thread-menu"
        disabled={disabled}
        title={tr("Действия с беседой")}
        aria-label={tr("Действия с беседой") + " " + title.slice(0, 60)}
      >
        <Ellipsis />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="thread-actions"
          align="end"
          side="bottom"
          sideOffset={5}
          collisionPadding={8}
          hideWhenDetached
          aria-label={tr("Действия с беседой") + " " + title.slice(0, 60)}
        >
          {confirm ? (
            <>
              <p className="px-2 py-1 font-semibold">
                {tr("Удалить беседу навсегда?")}
              </p>
              <button
                className="row"
                disabled={busy}
                onClick={() => ask(false)}
              >
                {tr("Отмена")}
              </button>
            </>
          ) : (
            <button
              className="row"
              disabled={busy}
              onClick={() => void apply("archive")}
            >
              <Archive />
              {tr("В архив")}
            </button>
          )}
          <button
            className="row danger"
            disabled={busy}
            onClick={() => (confirm ? void apply("delete") : ask(true))}
          >
            <Trash2 />
            {confirm ? tr("Подтвердить удаление") : tr("Удалить")}
          </button>
          {busy && <p role="status">{tr("Сохраняем изменения…")}</p>}
          {error && <p role="alert">{error}</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
