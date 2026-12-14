import * as Dialog from "@radix-ui/react-dialog";
import { History as HistoryIcon, X } from "lucide-react";
import { useState } from "react";
import { useChat, type Thread } from "./store";
import { forProfile, codexError, type Connection } from "./stream";

type Entry = { id: string; preview: string };
type Action = "archive" | "unarchive" | "delete";
export function History({
  remote,
  disabled,
  working,
  cover,
  onSelect,
}: {
  remote?: Thread;
  disabled: boolean;
  working: boolean;
  cover: (open: boolean) => void;
  onSelect: () => void;
}) {
  const { threads, select, update, connected, remove, createThread } =
    useChat();
  const owner = threads.find(
    (t) => t.id === useChat.getState().active,
  )!.profileId;
  const api = forProfile(owner);
  const [open, setOpen] = useState(false);
  const [query, search] = useState("");
  const [profile, source] = useState("");
  const [sources, profiles] = useState<{ id: string; name: string }[]>([]);
  const [archive, setArchive] = useState(false);
  const [list, rows] = useState<Entry[]>([]);
  const [cursor, page] = useState("");
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [selected, pick] = useState("");
  const [preview, show] = useState<Connection>();
  const [draft, edit] = useState("");
  const [confirm, ask] = useState(false);
  const own = profile === remote?.profileId;
  const demo = threads.filter(
    (t) => t.profileId === owner && !t.model && !!t.archived === archive,
  );
  const local = profile
    ? undefined
    : demo.find((t) => String(t.id) === selected);
  const entries = profile
    ? list
    : demo.map((t) => ({
        id: String(t.id),
        preview:
          t.messages.map((m) => m.text).join(" ") || t.draft || "Новый чат",
      }));
  const filtered = entries.filter((item) =>
    item.preview.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  function reset() {
    pick("");
    show(undefined);
    ask(false);
    edit("");
  }
  async function run(action: () => Promise<void>) {
    wait(true);
    warn("");
    try {
      await action();
    } catch (e) {
      warn(codexError(e));
    } finally {
      wait(false);
    }
  }
  async function load(id: string, archived: boolean, next = "") {
    reset();
    source(id);
    setArchive(archived);
    if (!next) {
      rows([]);
      page("");
      search("");
    }
    if (!id || !api?.BrowseHistory) return;
    const data = await api.BrowseHistory(id, archived, next);
    profiles(data.sources ?? []);
    rows((old) =>
      next ? [...old, ...(data.threads ?? [])] : (data.threads ?? []),
    );
    page(data.next);
  }
  function close() {
    cover(false);
    setOpen(false);
    reset();
  }
  function finish() {
    close();
    onSelect();
  }
  async function read(id: string, next = "") {
    if (!next) reset();
    if (!profile) {
      pick(id);
      return;
    }
    const view = await api!.ReadHistory!(profile, id, next, 0);
    const messages = [
      ...view.messages,
      ...(next ? (preview?.messages ?? []) : []),
    ];
    show({ ...view, messages });
    pick(id);
    const prefix = view.messages
      .map((m) => (m.role === "user" ? "Я" : "Ассистент") + ": " + m.text)
      .join("\n\n");
    edit(next ? [prefix, draft].filter(Boolean).join("\n\n") : prefix);
  }
  async function change(action: Action) {
    if (profile) {
      const ids = await api!.ChangeHistory!(profile, selected, action, confirm);
      remove(ids ?? []);
      await load(profile, archive);
    } else if (local) {
      if (action === "unarchive")
        update(local.id, (t) => ({ ...t, archived: false }));
      else remove([local.id], action === "archive");
      reset();
    }
  }
  async function resume() {
    if (local) select(local.id);
    else {
      const session = await api!.ReadHistory!(
        profile,
        selected,
        "",
        Math.max(...threads.map((t) => t.id)) + 1,
      );
      if (session.local) connected(session.local, session);
    }
    finish();
  }
  function transfer() {
    if (!remote || !draft.trim() || draft.length > 4000) return;
    select(remote.id);
    createThread();
    update(useChat.getState().active, (t) => ({ ...t, draft }));
    finish();
  }
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        if (!value) {
          close();
          return;
        }
        cover(true);
        setOpen(true);
        void run(() => load(remote?.profileId ?? "", false));
      }}
    >
      <Dialog.Trigger className="row" disabled={disabled}>
        <HistoryIcon />
        История
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <Dialog.Content className="modal history">
          <Dialog.Title className="text-xl font-semibold">
            Общая история
          </Dialog.Title>
          <Dialog.Description className="caption">
            Выберите профиль и беседу для просмотра
          </Dialog.Description>
          <Dialog.Close
            className="icon absolute top-4 right-4"
            aria-label="Закрыть"
            disabled={busy}
          >
            <X />
          </Dialog.Close>
          {error && <p role="alert">{error}</p>}
          <fieldset disabled={busy} className="min-w-0">
            <div className="options">
              <select
                aria-label="Профиль истории"
                value={profile}
                onChange={(e) => void run(() => load(e.target.value, false))}
              >
                <option value="">Демочат</option>
                {remote && (
                  <option value={remote.profileId}>Текущий профиль</option>
                )}
                {sources
                  .filter((p) => p.id !== remote?.profileId)
                  .map((p, i) => (
                    <option key={p.id} value={p.id}>
                      {p.name || "Профиль " + (i + 1)}
                    </option>
                  ))}
              </select>
              <button
                aria-pressed={archive}
                onClick={() => void run(() => load(profile, !archive))}
              >
                {archive ? "К беседам" : "Архив"}
              </button>
            </div>
            {!selected ? (
              <>
                <input
                  type="search"
                  aria-label="Поиск бесед"
                  placeholder="Поиск по загруженным беседам"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <div className="max-h-[42dvh] overflow-auto">
                  {filtered.map((item) => (
                    <button
                      className="row"
                      key={item.id}
                      onClick={() => void run(() => read(item.id))}
                    >
                      <span className="truncate">
                        {item.preview || "Без названия"}
                      </span>
                    </button>
                  ))}
                  {!filtered.length && !busy && (
                    <p className="caption py-4">Бесед не найдено</p>
                  )}
                  {cursor && (
                    <button
                      className="row"
                      onClick={() =>
                        void run(() => load(profile, archive, cursor))
                      }
                    >
                      Ещё беседы
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <button className="row" onClick={reset}>
                  К списку
                </button>
                {preview?.nextCursor && (
                  <button
                    className="row"
                    onClick={() =>
                      void run(() => read(selected, preview.nextCursor))
                    }
                  >
                    Загрузить начало
                  </button>
                )}
                <div className="max-h-[30dvh] overflow-auto">
                  {(preview?.messages ?? local?.messages)?.map((m) => (
                    <p
                      className="whitespace-pre-wrap wrap-anywhere mb-2"
                      key={m.id}
                    >
                      {m.text}
                    </p>
                  ))}
                </div>
                {profile && !own ? (
                  <>
                    <label>
                      Черновик для текущего профиля
                      <textarea
                        value={draft}
                        onChange={(e) => edit(e.target.value)}
                        rows={5}
                      />
                    </label>
                    <p className="caption">
                      {draft.length} / 4000 · Только текст, без вложений
                    </p>
                    <button
                      className="new row"
                      disabled={!draft.trim() || draft.length > 4000}
                      onClick={transfer}
                    >
                      Перенести в новый чат
                    </button>
                  </>
                ) : confirm ? (
                  <>
                    <p>Удалить беседу без возможности восстановления?</p>
                    <div className="options">
                      <button onClick={() => ask(false)}>Отмена</button>
                      <button onClick={() => void run(() => change("delete"))}>
                        Подтвердить удаление
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="options">
                    {!archive && (
                      <button
                        disabled={working && !!profile}
                        onClick={() => void run(resume)}
                      >
                        Открыть
                      </button>
                    )}
                    <button
                      disabled={working || local?.task?.status === "running"}
                      onClick={() =>
                        void run(() =>
                          change(archive ? "unarchive" : "archive"),
                        )
                      }
                    >
                      {archive ? "Восстановить" : "В архив"}
                    </button>
                    <button
                      disabled={working || local?.task?.status === "running"}
                      onClick={() => ask(true)}
                    >
                      Удалить
                    </button>
                  </div>
                )}
              </>
            )}
          </fieldset>
          {busy && <p role="status">Загрузка…</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
