import { tr, locale } from "./i18n";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CircleUserRound,
  Folder,
  History as HistoryIcon,
  MessageSquare,
  Search,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { profileName } from "./Appearance";
import { Picker } from "./Picker";
import { useChat, type Thread } from "./store";
import {
  forProfile,
  codexError,
  type Connection,
  type HistoryEntry as Entry,
} from "./stream";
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
const tabs = [
  {
    id: "all",
    get label() {
      return tr("Все");
    },
  },
  {
    id: "chat",
    get label() {
      return tr("Чат");
    },
  },
  { id: "project", label: "Nexora Code" },
] as const;
type Tab = (typeof tabs)[number]["id"];

function ArchiveTabs({
  value,
  onChange,
  panel,
}: {
  value: Tab;
  onChange: (tab: Tab) => void;
  panel: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={tr("Беседы в архиве")}
      className="archive-tabs"
    >
      {tabs.map(({ id, label }, index) => (
        <button
          key={id}
          id={panel + id}
          role="tab"
          aria-selected={value === id}
          aria-controls={panel}
          tabIndex={value === id ? 0 : -1}
          onClick={() => onChange(id)}
          onKeyDown={(event) => {
            let next;
            switch (event.key) {
              case "ArrowLeft":
                next = (index + tabs.length - 1) % tabs.length;
                break;
              case "ArrowRight":
                next = (index + 1) % tabs.length;
                break;
              case "Home":
                next = 0;
                break;
              case "End":
                next = tabs.length - 1;
                break;
              default:
                return;
            }
            event.preventDefault();
            onChange(tabs[next].id);
            document.getElementById(panel + tabs[next].id)?.focus();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const formatDate = () =>
  new Intl.DateTimeFormat(locale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
function title(row: Entry) {
  return row.preview?.trim() || tr("Без названия");
}
function modeLabel(row: Entry) {
  if (!row.project) return tr("Чат");
  return row.projectName ? "Nexora Code · " + row.projectName : "Nexora Code";
}

async function openSaved(profile: string, id: string, background = false) {
  const state = useChat.getState();
  const local = Math.max(...state.threads.map((t) => t.id)) + 1;
  const session = await forProfile(profile)?.ReadHistory?.(
    profile,
    id,
    "",
    local,
  );
  if (!session?.local || session.profileId !== profile)
    throw Error(tr("Не удалось открыть беседу."));
  state.connected(session.local, session, background);
}

// Загружаем только заголовки. Тексты и вложения запрашиваем при выборе.
export function RecentThreads({
  owner,
  disabled,
  pending,
  onSelect,
  onError,
}: {
  owner: string;
  disabled: boolean;
  pending: (value: boolean) => void;
  onSelect: () => void;
  onError: (message: string) => void;
}) {
  const [rows, setRows] = useState<Entry[]>([]);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await forProfile(owner)?.BrowseHistory?.(owner, false, "");
        if (!active) return;
        const open = new Set(
          useChat
            .getState()
            .threads.filter((t) => t.profileId === owner)
            .map((t) => t.conversationId),
        );
        setRows((data?.threads ?? []).filter((row) => !open.has(row.id)));
      } catch (error) {
        if (active) onError(codexError(error));
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [owner, onError]);
  async function resume(id: string) {
    pending(true);
    onError("");
    try {
      await openSaved(owner, id);
      setRows((old) => old.filter((row) => row.id !== id));
      onSelect();
    } catch (error) {
      onError(codexError(error));
    } finally {
      pending(false);
    }
  }
  return rows.map((row) => (
    <div className="thread-item" key={row.id}>
      <button
        className="row"
        disabled={disabled}
        onClick={() => void resume(row.id)}
        title={title(row)}
      >
        <MessageSquare />
        <span className="truncate">
          {row.project ? "Nexora Code · " : tr("Чат ·") + " "}
          {title(row)}
        </span>
      </button>
    </div>
  ));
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
        {tr("История бесед")}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <HistoryPage {...props} key={props.remote.profileId} />
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function HistoryPage({ remote, working, panel, navigate, onSelect }: Props) {
  const { select, update, remove, createThread } = useChat.getState();
  const owner = remote.profileId;
  const api = forProfile(owner);
  const archive = panel !== "history";
  const [tab, setTab] = useState<Tab>("all");
  const tabPanel = useId();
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
    : tr("Текущий профиль");
  const project = remote.defaultFolder
    ? tr("Папка профиля")
    : remote.folder?.split(/[\\/]/).pop() || tr("Текущий проект");
  const term = query.trim().toLocaleLowerCase();
  const filtered = list.filter((item) => {
    if (archive && tab !== "all" && !!item.project !== (tab === "project"))
      return false;
    return (
      title(item).toLocaleLowerCase().includes(term) ||
      (archive && item.projectName?.toLocaleLowerCase().includes(term))
    );
  });
  const emptyArchive = archive && !term && tab === "all" && !cursor;

  useEffect(() => {
    let current = true;
    async function load() {
      setLoading(true);
      rows([]);
      page("");
      search("");
      setTab("all");
      ask("");
      warn("");
      notify("");
      try {
        const service = forProfile(owner);
        if (!service?.BrowseHistory) throw Error(tr("История недоступна."));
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
    if (!own && !archive) {
      const prefix = messages
        .map(
          (m) =>
            (m.role === "user" ? tr("Я") : tr("Ассистент")) + ": " + m.text,
        )
        .join("\n\n");
      edit(next ? [prefix, draft].filter(Boolean).join("\n\n") : prefix);
    }
  }
  function finish() {
    navigate();
    onSelect();
  }
  async function resume(row: Entry, background = false) {
    await openSaved(profile, row.id, background);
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
      notify(tr("Беседа удалена."));
      return;
    }
    if (row.otherProject) {
      const folder = row.projectName
        ? tr("папку «") + row.projectName + (locale() === "ru" ? "»" : "”")
        : tr("папку профиля");
      notify(
        tr("Беседа восстановлена. В режиме Nexora Code выберите") +
          " " +
          folder +
          (" " + tr("и откройте историю бесед.")),
      );
      return;
    }
    try {
      await resume(row, true);
      notify(
        !!row.project === (remote.mode === "project")
          ? tr("Беседа восстановлена в боковой панели.")
          : tr("Беседа восстановлена в режиме «") +
              (row.project ? "Nexora Code" : tr("Чат")) +
              (locale() === "ru" ? "»." : "”."),
      );
    } catch {
      warn(tr("Беседа восстановлена. Откройте её через «История бесед»."));
    }
  }
  function transfer() {
    if (archive || !draft.trim() || draft.length > 4000) return;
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
        {tr("Восстановить")}
      </button>
    );
  }
  function deletion(row: Entry) {
    return (
      <div
        className="history-confirm"
        role="group"
        aria-label={tr("Подтверждение удаления")}
      >
        <div>
          <strong>{tr("Удалить беседу навсегда?")}</strong>
          <p className="caption truncate">{title(row)}</p>
        </div>
        <button className="history-action" onClick={() => ask("")}>
          {tr("Отмена")}
        </button>
        <button
          className="history-action danger"
          disabled={working}
          onClick={() => void run(() => change(row, "delete"))}
        >
          {tr("Подтвердить удаление")}
        </button>
      </div>
    );
  }
  const heading = archive ? tr("Архив бесед") : tr("История бесед");
  const settings = panel === "settingsArchive";
  const backLabel = selected
    ? tr("К списку")
    : settings
      ? tr("К настройкам")
      : tr("К истории");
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
          <Dialog.Description
            className={archive && !selected ? "sr-only" : "caption truncate"}
          >
            {archive
              ? selected
                ? modeLabel(selected)
                : tr("Беседы выбранного профиля во всех проектах и режимах")
              : remote.mode === "project"
                ? "Nexora Code · " +
                  (own ? project : tr("Проект выбранного профиля"))
                : tr("Режим «Чат»")}
          </Dialog.Description>
        </div>
        {!archive && !selected && (
          <button
            className="history-action"
            disabled={busy}
            onClick={() => navigate("archive")}
          >
            <Archive aria-hidden />
            {tr("Архив")}
          </button>
        )}
        <Dialog.Close
          className="icon"
          aria-label={tr("Закрыть")}
          disabled={pending}
        >
          <X />
        </Dialog.Close>
      </div>
      {!own && archive && (
        <p className="caption history-hint">
          {tr(
            "Для восстановления переключитесь на этот профиль в боковой панели.",
          )}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {working && own && (
        <p className="caption history-hint">
          {tr("Пока идёт ответ, доступен только просмотр.")}
        </p>
      )}
      {busy && <p role="status">{tr("Загрузка…")}</p>}
      <fieldset disabled={busy} className="history-body">
        {!selected ? (
          <>
            <div className="history-filters">
              {archive && (
                <ArchiveTabs
                  value={tab}
                  panel={tabPanel}
                  onChange={(value) => {
                    setTab(value);
                    ask("");
                    notify("");
                  }}
                />
              )}
              <label className="history-search">
                <Search aria-hidden />
                <input
                  type="search"
                  aria-label={tr("Поиск бесед")}
                  placeholder={
                    archive ? tr("Беседа или проект") : tr("Поиск бесед")
                  }
                  value={query}
                  onChange={(e) => {
                    ask("");
                    search(e.target.value);
                  }}
                />
              </label>
              {others.length > 0 && (
                <Picker
                  label={tr("Профиль истории")}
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
            <div
              className="history-scroll"
              key={profile + tab}
              id={tabPanel}
              role={archive ? "tabpanel" : undefined}
              aria-labelledby={archive ? tabPanel + tab : undefined}
              tabIndex={archive ? 0 : undefined}
            >
              {filtered.map((row) => (
                <div className="history-entry" key={row.id}>
                  {confirm === row.id ? (
                    deletion(row)
                  ) : (
                    <>
                      <button
                        className="history-name"
                        title={
                          archive
                            ? title(row) + " · " + modeLabel(row)
                            : title(row)
                        }
                        aria-label={title(row)}
                        aria-description={archive ? modeLabel(row) : undefined}
                        onClick={() => void run(() => read(row))}
                      >
                        {row.project ? (
                          <SquareTerminal
                            className="history-terminal"
                            aria-hidden
                          />
                        ) : (
                          <MessageSquare aria-hidden />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">{title(row)}</span>
                          <span className="history-meta">
                            {archive && row.project && row.projectName && (
                              <span className="history-folder">
                                <Folder aria-hidden />
                                <span className="truncate">
                                  {row.projectName}
                                </span>
                              </span>
                            )}
                            {!!row.updatedAt && (
                              <time
                                dateTime={new Date(
                                  row.updatedAt * 1000,
                                ).toISOString()}
                              >
                                {formatDate().format(row.updatedAt * 1000)}
                              </time>
                            )}
                          </span>
                        </span>
                      </button>
                      {own && archive && (
                        <>
                          {restore(row)}
                          <button
                            className="icon danger"
                            disabled={working}
                            aria-label={tr("Удалить беседу") + " " + title(row)}
                            title={tr("Удалить")}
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
                    {emptyArchive ? tr("Архив пуст") : tr("Бесед не найдено")}
                  </strong>
                  {emptyArchive && (
                    <p>{tr("Здесь появятся беседы, отправленные в архив.")}</p>
                  )}
                  {query.trim() && (
                    <button
                      className="history-action"
                      onClick={() => search("")}
                    >
                      {tr("Очистить поиск")}
                    </button>
                  )}
                  {cursor && (
                    <p>{tr("Показаны результаты по загруженным беседам.")}</p>
                  )}
                </div>
              )}
              {cursor && (
                <button
                  className="history-action mx-auto"
                  onClick={() => void run(more)}
                >
                  {tr("Ещё беседы")}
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
                  {tr("Загрузить начало")}
                </button>
              )}
              {preview?.messages.map((m) => (
                <div key={m.id} className="history-message">
                  <strong>{m.role === "user" ? tr("Вы") : "Nexora"}</strong>
                  <p>{m.text}</p>
                </div>
              ))}
              {!preview?.messages.length && (
                <p className="caption">{tr("Нет сообщений для просмотра.")}</p>
              )}
            </div>
            {!own && archive ? null : !own ? (
              <div className="history-transfer">
                <label>
                  {tr("Черновик для текущего профиля")}
                  <textarea
                    value={draft}
                    onChange={(e) => edit(e.target.value)}
                    rows={3}
                  />
                </label>
                <div className="history-actions">
                  <span className="caption">
                    {draft.length} {tr("/ 4000 · Только текст, без вложений")}
                  </span>
                  <button
                    className="history-action restore"
                    disabled={!draft.trim() || draft.length > 4000}
                    onClick={transfer}
                  >
                    {tr("Перенести в новый чат")}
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
                      {tr("Удалить")}
                    </button>
                    {archive ? (
                      restore(selected)
                    ) : (
                      <button
                        className="history-action restore"
                        disabled={working}
                        onClick={() => void run(() => resume(selected))}
                      >
                        {tr("Открыть")}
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
