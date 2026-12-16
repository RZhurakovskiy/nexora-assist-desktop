import * as Dialog from "@radix-ui/react-dialog";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CircleUserRound,
  History as HistoryIcon,
  MessageSquare,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { profileName } from "./Appearance";
import { Picker } from "./Picker";
import { useChat, type Thread } from "./store";
import { forProfile, codexError, type Connection } from "./stream";
import "./history.css";

export type LibraryPanel =
  "history" | "archive" | "settingsArchive" | "settings";
type Props = {
  remote: Thread;
  disabled: boolean;
  working: boolean;
  panel?: LibraryPanel;
  navigate: (panel?: LibraryPanel) => void;
  onSelect: () => void;
};
type Entry = { id: string; preview: string; updatedAt?: number };
const formatDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
function title(row: Entry) {
  return row.preview?.trim() || "Без названия";
}

export function History(props: Props) {
  const { panel, navigate, disabled } = props;
  const open = !!panel && panel !== "settings";
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => navigate(value ? "history" : undefined)}
    >
      <Dialog.Trigger className="row" disabled={disabled}>
        <HistoryIcon aria-hidden />
        История бесед
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <HistoryPage {...props} key={props.remote.profileId} />
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function HistoryPage({ remote, working, panel, navigate, onSelect }: Props) {
  const { select, update, connected, remove, createThread } =
    useChat.getState();
  const owner = remote.profileId;
  const api = forProfile(owner);
  const archive = panel !== "history";
  const [query, search] = useState("");
  const [profile, source] = useState(owner);
  const [sources, profiles] = useState<{ id: string; name: string }[]>([]);
  const [list, rows] = useState<Entry[]>([]);
  const [cursor, page] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, wait] = useState(false);
  const busy = loading || pending;
  const [error, warn] = useState("");
  const [notice, notify] = useState("");
  const [selected, pick] = useState<Entry>();
  const [preview, show] = useState<Connection>();
  const [draft, edit] = useState("");
  const [confirm, ask] = useState("");
  const own = profile === owner;
  const others = sources.filter((p) => p.id !== owner);
  const activeSource = sources.find((p) => p.id === owner);
  const currentName = activeSource
    ? profileName(activeSource, sources.indexOf(activeSource))
    : "Текущий профиль";
  const project = remote.defaultFolder
    ? "Папка профиля"
    : remote.folder?.split(/[\\/]/).pop() || "Текущий проект";
  const filtered = list.filter((item) =>
    title(item).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );

  useEffect(() => {
    let current = true;
    async function load() {
      setLoading(true);
      rows([]);
      page("");
      search("");
      ask("");
      warn("");
      notify("");
      try {
        const service = forProfile(owner);
        if (!service?.BrowseHistory) throw Error("История недоступна.");
        const data = await service.BrowseHistory(profile, archive, "");
        if (!current) return;
        profiles(data.sources ?? []);
        rows(data.threads ?? []);
        page(data.next ?? "");
      } catch (e) {
        if (current) warn(codexError(e));
      } finally {
        if (current) setLoading(false);
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [owner, profile, archive]);

  function reset() {
    pick(undefined);
    show(undefined);
    ask("");
    edit("");
    warn("");
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    wait(true);
    warn("");
    notify("");
    try {
      await action();
    } catch (e) {
      warn(codexError(e));
    } finally {
      wait(false);
    }
  }
  async function more() {
    const data = await api!.BrowseHistory!(profile, archive, cursor);
    rows((old) => [...old, ...(data.threads ?? [])]);
    page(data.next ?? "");
  }
  async function read(row: Entry, next = "") {
    const view = await api!.ReadHistory!(profile, row.id, next, 0);
    const messages = view.messages ?? [];
    show({
      ...view,
      messages: [...messages, ...(next ? (preview?.messages ?? []) : [])],
    });
    ask("");
    pick(row);
    if (!own) {
      const prefix = messages
        .map((m) => (m.role === "user" ? "Я" : "Ассистент") + ": " + m.text)
        .join("\n\n");
      edit(next ? [prefix, draft].filter(Boolean).join("\n\n") : prefix);
    }
  }
  function finish() {
    navigate();
    onSelect();
  }
  async function resume(row: Entry, background = false) {
    const local = Math.max(...useChat.getState().threads.map((t) => t.id)) + 1;
    const session = await api!.ReadHistory!(profile, row.id, "", local);
    if (!session.local) throw Error("Не удалось открыть беседу.");
    connected(session.local, session, background);
    if (!background) finish();
  }
  async function change(row: Entry, action: "unarchive" | "delete") {
    if (
      !own ||
      working ||
      (action === "delete" ? confirm !== row.id : !archive)
    )
      return;
    const ids = await api!.ChangeHistory!(
      profile,
      row.id,
      action,
      action === "delete",
    );
    if (ids?.length) remove(ids);
    rows((old) => old.filter((item) => item.id !== row.id));
    reset();
    if (action === "delete") {
      notify("Беседа удалена.");
      return;
    }
    try {
      await resume(row, true);
      notify("Беседа восстановлена в боковой панели.");
    } catch {
      warn("Беседа восстановлена. Откройте её через «История бесед».");
    }
  }
  function transfer() {
    if (!draft.trim() || draft.length > 4000) return;
    select(remote.id);
    createThread();
    update(useChat.getState().active, (t) => ({ ...t, draft }));
    finish();
  }
  function restore(row: Entry) {
    return (
      <button
        className="history-action restore"
        disabled={working}
        onClick={() => void run(() => change(row, "unarchive"))}
      >
        <ArchiveRestore aria-hidden />
        Восстановить
      </button>
    );
  }
  function deletion(row: Entry) {
    return (
      <div
        className="history-confirm"
        role="group"
        aria-label="Подтверждение удаления"
      >
        <div>
          <strong>Удалить беседу навсегда?</strong>
          <p className="caption truncate">{title(row)}</p>
        </div>
        <button className="history-action" onClick={() => ask("")}>
          Отмена
        </button>
        <button
          className="history-action danger"
          disabled={working}
          onClick={() => void run(() => change(row, "delete"))}
        >
          Подтвердить удаление
        </button>
      </div>
    );
  }
  const heading = archive ? "Архив бесед" : "История бесед";
  const settings = panel === "settingsArchive";
  const backLabel = selected
    ? "К списку"
    : settings
      ? "К настройкам"
      : "К истории";
  return (
    <Dialog.Content
      className="modal history"
      onEscapeKeyDown={(e) => {
        if (confirm || selected || pending) e.preventDefault();
        if (busy) return;
        if (confirm) ask("");
        else if (selected) reset();
      }}
      onInteractOutside={(e) => {
        if (pending) e.preventDefault();
      }}
    >
      <div className="history-heading">
        {(archive || selected) && (
          <button
            className="icon"
            aria-label={backLabel}
            title={backLabel}
            disabled={busy}
            onClick={() =>
              selected ? reset() : navigate(settings ? "settings" : "history")
            }
          >
            <ArrowLeft aria-hidden />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <Dialog.Title className="truncate">{heading}</Dialog.Title>
          <Dialog.Description className="caption truncate">
            {remote.mode === "project"
              ? "Codex · " + (own ? project : "Проект выбранного профиля")
              : "Режим «Чат»"}
          </Dialog.Description>
        </div>
        {!archive && !selected && (
          <button
            className="history-action"
            disabled={busy}
            onClick={() => navigate("archive")}
          >
            <Archive aria-hidden />
            Архив
          </button>
        )}
        <Dialog.Close className="icon" aria-label="Закрыть" disabled={pending}>
          <X />
        </Dialog.Close>
      </div>
      {!own && archive && (
        <p className="caption history-hint">
          Для восстановления переключитесь на этот профиль в боковой панели.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {working && own && (
        <p className="caption history-hint">
          Пока идёт ответ, доступен только просмотр.
        </p>
      )}
      {busy && <p role="status">Загрузка…</p>}
      <fieldset disabled={busy} className="history-body">
        {!selected ? (
          <>
            <div className="history-filters">
              <label className="history-search">
                <Search aria-hidden />
                <input
                  type="search"
                  aria-label="Поиск бесед"
                  placeholder={archive ? "Поиск в архиве" : "Поиск бесед"}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              {others.length > 0 && (
                <Picker
                  label="Профиль истории"
                  icon={CircleUserRound}
                  disabled={busy}
                  value={profile}
                  onChange={source}
                  options={[
                    { value: owner, label: currentName },
                    ...others.map((p) => ({
                      value: p.id,
                      label: profileName(
                        p,
                        sources.findIndex((item) => item.id === p.id),
                      ),
                    })),
                  ]}
                />
              )}
            </div>
            <div className="history-scroll" key={profile}>
              {filtered.map((row) => (
                <div className="history-entry" key={row.id}>
                  {confirm === row.id ? (
                    deletion(row)
                  ) : (
                    <>
                      <button
                        className="history-name"
                        title={title(row)}
                        aria-label={title(row)}
                        onClick={() => void run(() => read(row))}
                      >
                        <MessageSquare aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate">{title(row)}</span>
                          {!!row.updatedAt && (
                            <time>
                              {formatDate.format(row.updatedAt * 1000)}
                            </time>
                          )}
                        </span>
                      </button>
                      {own && archive && (
                        <>
                          {restore(row)}
                          <button
                            className="icon danger"
                            disabled={working}
                            aria-label={"Удалить беседу " + title(row)}
                            title="Удалить"
                            onClick={() => ask(row.id)}
                          >
                            <Trash2 aria-hidden />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              ))}
              {!filtered.length && !busy && !error && (
                <div className="history-empty">
                  {query.trim() ? (
                    <Search aria-hidden />
                  ) : (
                    <Archive aria-hidden />
                  )}
                  <strong>
                    {archive && !query.trim() && !cursor
                      ? "Архив пуст"
                      : "Бесед не найдено"}
                  </strong>
                  {archive && !query.trim() && !cursor && (
                    <p>Здесь появятся беседы, отправленные в архив.</p>
                  )}
                  {query.trim() && (
                    <button
                      className="history-action"
                      onClick={() => search("")}
                    >
                      Очистить поиск
                    </button>
                  )}
                  {cursor && <p>Показаны результаты по загруженным беседам.</p>}
                </div>
              )}
              {cursor && (
                <button
                  className="history-action mx-auto"
                  onClick={() => void run(more)}
                >
                  Ещё беседы
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <strong
              className="history-subject truncate"
              title={title(selected)}
            >
              {title(selected)}
            </strong>
            <div className="history-scroll history-preview">
              {preview?.nextCursor && (
                <button
                  className="history-action mx-auto"
                  onClick={() =>
                    void run(() => read(selected, preview.nextCursor))
                  }
                >
                  Загрузить начало
                </button>
              )}
              {preview?.messages.map((m) => (
                <div key={m.id} className="history-message">
                  <strong>{m.role === "user" ? "Вы" : "Nexora"}</strong>
                  <p>{m.text}</p>
                </div>
              ))}
              {!preview?.messages.length && (
                <p className="caption">Нет сообщений для просмотра.</p>
              )}
            </div>
            {!own ? (
              <div className="history-transfer">
                <label>
                  Черновик для текущего профиля
                  <textarea
                    value={draft}
                    onChange={(e) => edit(e.target.value)}
                    rows={3}
                  />
                </label>
                <div className="history-actions">
                  <span className="caption">
                    {draft.length} / 4000 · Только текст, без вложений
                  </span>
                  <button
                    className="history-action restore"
                    disabled={!draft.trim() || draft.length > 4000}
                    onClick={transfer}
                  >
                    Перенести в новый чат
                  </button>
                </div>
              </div>
            ) : (
              <div className="history-actions">
                {confirm ? (
                  deletion(selected)
                ) : (
                  <>
                    <button
                      className="history-action danger"
                      disabled={working}
                      onClick={() => ask(selected.id)}
                    >
                      <Trash2 aria-hidden />
                      Удалить
                    </button>
                    {archive ? (
                      restore(selected)
                    ) : (
                      <button
                        className="history-action restore"
                        disabled={working}
                        onClick={() => void run(() => resume(selected))}
                      >
                        Открыть
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </fieldset>
    </Dialog.Content>
  );
}
