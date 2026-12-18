import { tr } from "./i18n";
import * as Dialog from "@radix-ui/react-dialog";
import { useState, useEffect } from "react";
import {
  ArrowLeft,
  Blocks,
  ChevronRight,
  RefreshCw,
  Search,
  Plus,
  X,
  Globe,
  Terminal,
  Plug,
  BookOpen,
  GitBranch,
  Layers,
  PanelsTopLeft,
  PenTool,
  Triangle,
} from "lucide-react";
import "./integrations.css";

const services = [
  {
    name: "figma",
    title: "Figma",
    url: "https://mcp.figma.com/mcp",
    get description() {
      return tr("Макеты, компоненты и стили");
    },
    icon: PenTool,
    color: "#ad416e",
  },
  {
    name: "yougile",
    title: "YouGile",
    url: "https://ru.yougile.com/data/ai/mcp",
    get description() {
      return tr("Доски, задачи и обсуждения");
    },
    icon: PanelsTopLeft,
    color: "#1577ce",
  },
  {
    name: "github",
    title: "GitHub",
    url: "https://api.githubcopilot.com/mcp/",
    get description() {
      return tr("Репозитории, задачи и код");
    },
    icon: GitBranch,
    color: "#393947",
  },
  {
    name: "notion",
    title: "Notion",
    url: "https://mcp.notion.com/mcp",
    get description() {
      return tr("Страницы и базы данных");
    },
    icon: BookOpen,
    color: "#595961",
  },
  {
    name: "linear",
    title: "Linear",
    url: "https://mcp.linear.app/mcp",
    get description() {
      return tr("Проекты, задачи и циклы");
    },
    icon: Layers,
    color: "#6055cb",
  },
  {
    name: "atlassian",
    title: "Atlassian",
    url: "https://mcp.atlassian.com/v2/mcp",
    get description() {
      return tr("Jira и Confluence");
    },
    icon: Triangle,
    color: "#125bdb",
  },
];
const labels = {
  get ready() {
    return tr("Подключено");
  },
  get disabled() {
    return tr("Отключено");
  },
  get login() {
    return tr("Требуется вход");
  },
  get error() {
    return tr("Ошибка подключения");
  },
  get pending() {
    return tr("Ожидает подключения");
  },
};
type Server = {
  name: string;
  address: string;
  enabled: boolean;
  status: keyof typeof labels;
  tools: string[];
  approval: string;
};
type Change = {
  action: "list" | "add" | "enable" | "disable" | "login" | "remove";
  name?: string;
  url?: string;
  command?: string;
  args?: string[];
  tokenEnv?: string;
  approval?: string;
};
export type IntegrationAPI = (
  owner: string,
  change: Change,
) => Promise<Server[] | null>;

export function IntegrationSettings({ onClick }: { onClick: () => void }) {
  return (
    <button className="row archive-settings" onClick={onClick}>
      <Blocks />
      {tr("Интеграции")}
      <ChevronRight className="ml-auto" />
    </button>
  );
}

export function Integrations({
  owner,
  cover,
  open,
}: {
  owner: string;
  cover?: (open: boolean) => void;
  open: boolean;
}) {
  const api = window.go?.codex?.Accounts?.Integrations;
  if (!api || !owner) return null;
  return (
    <Dialog.Root open={open} onOpenChange={cover}>
      <Dialog.Trigger
        title={tr("Интеграции")}
        aria-label={tr("Интеграции")}
        className="icon"
      >
        <Blocks />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <Dialog.Content className="modal integrations">
          <Catalog key={owner} owner={owner} api={api} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Catalog({ owner, api }: { owner: string; api: IntegrationAPI }) {
  const [rows, setRows] = useState<Server[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [query, search] = useState("");
  const [mine, filter] = useState(false);
  const [selected, select] = useState("");
  const [removing, remove] = useState(false);
  const service = services.find((s) => s.name === selected);
  const row = rows.find((s) => s.name === selected);
  const [local, setLocal] = useState(false);
  function show(name = "") {
    select(name);
    setLocal(false);
    remove(false);
    setError("");
    setNote("");
  }
  async function run(change: Change) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const data = await api(owner, change);
      if (change.action === "login") {
        setNote(
          tr("Завершите вход в браузере. При возвращении список обновится."),
        );
        return;
      }
      setRows(data ?? []);
      if (change.action === "remove") {
        show();
        filter(false);
      }
      if (change.action === "add") {
        show(change.name);
        search("");
      }
    } catch (e) {
      setError(tr(e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run({ action: "list" });
  }, []);
  useEffect(() => {
    if (!note || busy) return;
    const refresh = () => void run({ action: "list" });
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [note, busy]);
  const items = [
    ...services,
    ...rows
      .filter((r) => !services.some((s) => s.name === r.name))
      .map((r) => ({
        name: r.name,
        title: r.name,
        description: r.address,
        icon: r.address === "stdio" ? Terminal : Globe,
        color: "var(--accent)",
      })),
  ].filter(
    (s) =>
      (!mine || rows.some((r) => r.name === s.name)) &&
      [s.title, s.description, s.name]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="mc-line">
        {selected && (
          <button
            className="icon"
            title={tr("Назад")}
            disabled={busy}
            onClick={() => show()}
          >
            <ArrowLeft />
          </button>
        )}
        <Dialog.Title className="text-xl font-semibold">
          {selected
            ? service?.title || row?.name || tr("Свой MCP-сервер")
            : tr("Интеграции")}
        </Dialog.Title>
        <button
          className="icon ml-auto"
          title={tr("Обновить")}
          disabled={busy}
          onClick={() => run({ action: "list" })}
        >
          <RefreshCw />
        </button>
        <Dialog.Close className="icon" title={tr("Закрыть")}>
          <X />
        </Dialog.Close>
      </div>
      <Dialog.Description className="caption">
        {tr("Подключения действуют во всех беседах текущего профиля.")}
      </Dialog.Description>
      {busy && <p role="status">{tr("Проверяем подключения…")}</p>}
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!selected ? (
        <>
          <div className="mc-line mc-bar">
            <label className="mc-search">
              <Search />
              <input
                placeholder={tr("Поиск сервисов")}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <button
              className="mc-action"
              disabled={busy}
              onClick={() => show("+")}
            >
              <Plus /> {tr("Свой MCP-сервер")}
            </button>
          </div>
          <div className="mc-line mc-tabs">
            {[tr("Каталог"), tr("Мои подключения ·") + " " + rows.length].map(
              (s, i) => (
                <button
                  key={i}
                  aria-pressed={mine === !!i}
                  onClick={() => filter(!!i)}
                >
                  {s}
                </button>
              ),
            )}
          </div>
          <div className="mc-grid">
            {items.map((s) => {
              const r = rows.find((r) => r.name === s.name);
              return (
                <button
                  key={s.name}
                  className="mc-card"
                  disabled={busy}
                  onClick={() => show(s.name)}
                >
                  <span style={{ background: s.color }}>
                    <s.icon />
                  </span>
                  <div>
                    <strong>{s.title}</strong>
                    <small data-state={r?.status}>
                      {r ? labels[r.status] + " · " + r.address : s.description}
                    </small>
                  </div>
                  <ChevronRight className="ml-auto" />
                </button>
              );
            })}
          </div>
          {!items.length && (
            <p>
              {query
                ? tr("Ничего не найдено")
                : tr("Выберите сервис в каталоге или добавьте свой сервер.")}
            </p>
          )}
        </>
      ) : row ? (
        <div className="mc-details">
          <p data-state={row.status}>
            {labels[row.status]} · {row.address}
          </p>
          <p>
            {tr("Подтверждение действий:")}{" "}
            {row.approval === "prompt"
              ? tr("каждый вызов")
              : row.approval === "writes"
                ? tr("изменения")
                : tr("по настройкам сервера")}
          </p>
          {row.address === "ru.yougile.com" && row.status !== "ready" && (
            <p className="caption">
              {tr(
                "На странице входа YouGile выберите компанию и права для Nexora Code.",
              )}
            </p>
          )}
          {row.status === "error" && (
            <p>
              {tr(
                "Проверьте доступность сервера и авторизацию. Затем обновите список.",
              )}
            </p>
          )}
          <div className="mc-line">
            {row.enabled && row.address !== "stdio" && (
              <button
                className="mc-action"
                disabled={busy}
                onClick={() => run({ action: "login", name: selected })}
              >
                {row.status === "ready"
                  ? tr("Войти повторно")
                  : tr("Войти через браузер")}
              </button>
            )}
            <button
              disabled={busy}
              onClick={() =>
                run({
                  action: row.enabled ? "disable" : "enable",
                  name: selected,
                })
              }
            >
              {row.enabled ? tr("Отключить") : tr("Включить")}
            </button>
            <button disabled={busy} onClick={() => remove(true)}>
              {tr("Удалить")}
            </button>
          </div>
          {removing && (
            <div>
              <p>
                {tr(
                  "Удалить подключение из профиля? Доступ к аккаунту можно отозвать в самом сервисе.",
                )}
              </p>
              <div className="mc-line">
                <button
                  disabled={busy}
                  onClick={() => run({ action: "remove", name: selected })}
                >
                  {tr("Да, удалить")}
                </button>
                <button onClick={() => remove(false)}>{tr("Отмена")}</button>
              </div>
            </div>
          )}
          {row.enabled && (
            <details open>
              <summary>
                {tr("Инструменты ·")} {row.tools.length}
              </summary>
              {row.tools.map((t) => (
                <code key={t}>{t}</code>
              ))}
            </details>
          )}
        </div>
      ) : (
        <form
          className="mc-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const get = (s: string) => String(f.get(s) ?? "").trim();
            void run({
              action: "add",
              name: get("name"),
              approval: get("approval"),
              ...(local
                ? {
                    command: get("command"),
                    args: get("args").split(/\r?\n/).filter(Boolean),
                  }
                : { url: get("url"), tokenEnv: get("tokenEnv") }),
            });
          }}
        >
          {!service && (
            <div className="mc-line mc-tabs">
              <button
                type="button"
                aria-pressed={!local}
                onClick={() => setLocal(false)}
              >
                <Globe /> HTTP
              </button>
              <button
                type="button"
                aria-pressed={local}
                onClick={() => setLocal(true)}
              >
                <Terminal /> {tr("Локальный (stdio)")}
              </button>
            </div>
          )}
          <label>
            {tr("Имя сервера")}
            <input
              required
              name="name"
              pattern="[a-zA-Z0-9_\-]{1,64}"
              placeholder="my-server"
              defaultValue={service?.name}
              readOnly={!!service}
            />
          </label>
          {local ? (
            <>
              <label>
                {tr("Программа")}
                <input
                  required
                  name="command"
                  placeholder={tr("Путь к исполняемому файлу")}
                />
              </label>
              <label>
                {tr("Аргументы")}
                <textarea
                  name="args"
                  rows={2}
                  placeholder={tr("По одному на строку")}
                />
              </label>
              <label className="mc-consent">
                <input type="checkbox" required />
                {tr(
                  "Доверяю программе и разрешаю запуск с правами моего пользователя.",
                )}
              </label>
            </>
          ) : (
            <>
              <label>
                {tr("Адрес MCP")}
                <input
                  required
                  name="url"
                  type="url"
                  defaultValue={service?.url}
                  placeholder="https://example.com/mcp"
                />
              </label>
              <label>
                {tr("Переменная окружения с токеном (необязательно)")}
                <input
                  name="tokenEnv"
                  placeholder={tr("Имя переменной, например GITHUB_TOKEN")}
                  autoComplete="off"
                />
              </label>
            </>
          )}
          <label>
            {tr("Запрашивать подтверждение")}
            <select name="approval">
              <option value="prompt">{tr("При каждом вызове")}</option>
              <option value="writes">
                {tr("При изменениях и неизвестных действиях")}
              </option>
            </select>
          </label>
          <p className="caption">
            {local
              ? tr(
                  "Программа может получить доступ к файлам и переменным окружения.",
                )
              : tr(
                  "Сервер получит данные вызовов. Для OAuth после добавления выберите вход через браузер.",
                )}
          </p>
          <button className="mc-action" disabled={busy}>
            <Plug />
            {tr("Подключить")}
          </button>
        </form>
      )}
    </>
  );
}
