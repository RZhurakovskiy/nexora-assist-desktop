import { Picker } from "./Picker";
import {
  CircleUserRound,
  Boxes,
  Brain,
  GraduationCap,
  CornerDownLeft,
  SquareTerminal,
} from "lucide-react";
const levels: Record<string, string> = {
  none: "Без рассуждения",
  minimal: "Минимальный",
  low: "Низкий",
  medium: "Средний",
  high: "Высокий",
  xhigh: "Очень высокий",
};
import { Bubble, useReadingPosition } from "./Transcript";
import { ProjectTools } from "./ProjectTools";
import { Notes } from "./Notes";
import { History } from "./History";
import { SignIn } from "./SignIn";
import { Browser } from "./browser/Browser";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ImagePlus,
  ArrowUp,
  Check,
  Plug,
  LogOut,
  Globe,
  Laptop,
  MessageSquare,
  Moon,
  PanelLeft,
  Settings2,
  Square,
  SquarePen,
  UserPlus,
  Sun,
  X,
} from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { send, stop, useChat } from "./store";
import { codexError, stream, forProfile, type Profile } from "./stream";
import { useTheme } from "./theme";
import ribbon from "./ribbon.svg";
import "./styles.css";

function App({
  restore,
  initialTheme,
  profiles: initialProfiles,
}: {
  restore: boolean;
  initialTheme: string;
  profiles: Profile[];
}) {
  const [profiles, setProfiles] = useState(initialProfiles);
  const [adding, setAdding] = useState(false);
  const {
    active,
    threads: all,
    update,
    select,
    createThread,
    switchProfile,
  } = useChat();
  const thread = all.find((t) => t.id === active)!;
  const owner = thread.profileId;
  const threads = profiles.length
    ? all.filter((t) => t.profileId === owner)
    : all;
  const busy = thread.task?.status === "running";
  const [target, setTarget] = useState<{ url: string }>();
  const [browsing, browse] = useState(false);
  const [covered, cover] = useState(false);
  const [compact, setCompact] = useState(window.innerWidth < 960);
  const [collapsed, collapse] = useState(window.innerWidth < 960);
  const drawer = compact && !collapsed;
  useEffect(() => {
    const query = matchMedia("(width < 960px)");
    function resize() {
      setCompact(query.matches);
      collapse(query.matches);
    }
    function key(e: KeyboardEvent) {
      if (covered) return;
      if (e.key === "Escape" && query.matches) collapse(true);
      if (e.ctrlKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        collapse((v) => !v);
      }
    }
    query.addEventListener("change", resize);
    window.addEventListener("keydown", key);
    return () => {
      query.removeEventListener("change", resize);
      window.removeEventListener("keydown", key);
    };
  }, [covered]);
  const codex = forProfile(owner);
  const [toolsBusy, lockTools] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [limits, setLimits] = useState<Record<string, number | undefined>>({});
  const limit = limits[owner];
  function setLimit(value?: number) {
    setLimits((current) => ({ ...current, [owner]: value }));
  }
  const remote = thread;
  const signedOut = useRef(new Set<string>());
  const accounts = window.go?.codex?.Accounts;
  const previousModes = useRef(new Map<string, number>());
  async function changeMode() {
    if (!accounts || !remote || working || pending) return;
    const project = remote.mode !== "project";
    const mode = project ? "project" : "chat";
    previousModes.current.set(owner + remote.mode, remote.id);
    const other =
      threads.find(
        (t) =>
          !t.archived &&
          t.mode === mode &&
          t.id === previousModes.current.get(owner + mode),
      ) ?? threads.find((t) => !t.archived && t.model && t.mode === mode);
    const id = other?.id ?? Math.max(...all.map((t) => t.id)) + 1;
    setPending(true);
    try {
      const state = await accounts.Mode(owner, id, project);
      useChat.getState().connected(
        id,
        other
          ? {
              ...state,
              messages: other.messages,
              nextCursor: other.cursor ?? "",
            }
          : state,
      );
      browse(false);
      warn("");
    } catch (e) {
      warn(codexError(e));
    } finally {
      setPending(false);
    }
  }
  async function preferences(model: string, effort: string, study: string) {
    if (pending || working) return;
    setPending(true);
    try {
      await accounts?.Preferences(owner, model, effort, study);
      for (const t of threads)
        if (t.model && t.mode === thread.mode)
          update(t.id, (item) => ({ ...item, model, effort, study }));
      warn("");
    } catch (e) {
      warn(codexError(e));
    } finally {
      setPending(false);
    }
  }
  const working =
    toolsBusy || threads.some((t) => t.model && t.task?.status === "running");
  async function addProfile() {
    if (!accounts || pending || toolsBusy) return;
    setPending(true);
    setAdding(true);
    setNotice("");
    try {
      const id = Math.max(...all.map((t) => t.id)) + 1;
      const session = await accounts.AddProfile(id);
      setProfiles(await accounts.List());
      switchProfile(session.profileId);
      useChat.getState().connected(id, session);
      setLimits((current) => ({
        ...current,
        [session.profileId]: session.limits?.primary?.usedPercent,
      }));
      browse(false);
      warn("");
      if (compact) collapse(true);
    } catch (e) {
      setNotice(codexError(e));
    } finally {
      setPending(false);
      setAdding(false);
    }
  }
  async function account(action: "connect" | "logout" | "older") {
    if (!codex || pending || working) return;
    setPending(true);
    setNotice("");
    try {
      if (action === "logout") {
        await codex.Logout();
        signedOut.current.add(owner);
        useChat.getState().logout();
        setLimit(undefined);
      } else if (action === "older") {
        const page = await codex.Older(active, thread.cursor!);
        update(active, (t) => ({
          ...t,
          messages: [...page.messages, ...t.messages],
          cursor: page.nextCursor,
        }));
      } else {
        const id = active;
        const session = await codex.Connect(id, true);
        useChat.getState().connected(id, session);
        setLimit(session.limits?.primary?.usedPercent);
      }
      browse(false);
    } catch (error) {
      setNotice(codexError(error));
    } finally {
      setPending(false);
    }
  }
  const { theme, choose } = useTheme(initialTheme);
  const input = useRef<HTMLTextAreaElement>(null);
  const viewport = useReadingPosition(active, browsing, thread.messages);
  const draft = (value: string) =>
    update(active, (t) => ({ ...t, draft: value }));
  const [steering, setSteering] = useState(false);
  const [warning, warn] = useState("");
  async function attach(files: FileList) {
    const selection = Array.from(files).filter((f) =>
      f.type.startsWith("image/"),
    );
    if (!selection.length) return;
    if (
      selection.some(
        (f) =>
          !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
          f.size > 3145728,
      ) ||
      selection.length + (thread.images?.length ?? 0) > 4
    ) {
      warn("До четырёх PNG, JPEG или WebP по 3 МБ");
      return;
    }
    try {
      const data = await Promise.all(
        selection.map(
          (f) =>
            new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = reject;
              reader.readAsDataURL(f);
            }),
        ),
      );
      update(active, (t) => ({
        ...t,
        images: [...(t.images ?? []), ...data].slice(0, 4),
      }));
      warn("");
    } catch {
      warn("Не удалось прочитать изображение");
    }
  }
  async function steer() {
    if (
      !codex?.Steer ||
      !thread.task ||
      steering ||
      !thread.draft.trim() ||
      thread.images?.length
    )
      return;
    setSteering(true);
    try {
      await codex.Steer(thread.task.id, thread.draft);
      update(active, (t) => ({
        ...t,
        draft: t.draft === thread.draft ? "" : t.draft,
      }));
      warn("");
    } catch (e) {
      warn(codexError(e));
    } finally {
      setSteering(false);
    }
  }
  const submit = () => {
    if (busy) {
      if (thread.model) void steer();
      return;
    }
    if (pending || (thread.model && working)) return;
    void send(active, stream);
  };
  useEffect(() => {
    if (!browsing) input.current?.focus();
  }, [active, browsing, !!thread.model]);

  if (!thread.model)
    return (
      <SignIn
        key={owner}
        owner={owner}
        profiles={profiles}
        active={active}
        restore={restore && !signedOut.current.has(owner)}
        switchProfile={(id) => {
          setNotice("");
          warn("");
          switchProfile(id);
        }}
        connected={(session) => {
          signedOut.current.delete(owner);
          useChat.getState().connected(active, session);
          setLimit(session.limits?.primary?.usedPercent);
        }}
      />
    );
  return (
    <MotionConfig reducedMotion="user">
      <div className="shell flex h-dvh">
        {drawer && (
          <button
            className="scrim fixed inset-0"
            aria-label="Закрыть меню"
            onClick={() => collapse(true)}
          />
        )}
        {!collapsed && (
          <aside id="sidebar" className="flex flex-col gap-4 p-4">
            <div className="brand flex items-center gap-2 px-2 py-1">
              <img src={ribbon} alt="" />
              <span>
                Nexora <b>Assist</b>
              </span>
              {compact && (
                <button
                  className="icon ml-auto"
                  autoFocus
                  aria-label="Скрыть панель"
                  onClick={() => collapse(true)}
                >
                  <X />
                </button>
              )}
            </div>
            {profiles.length > 1 && (
              <label className="account-picker">
                <span className="caption">
                  Профиль{" "}
                  {all.some(
                    (t) => t.profileId !== owner && (t.unread || t.approval),
                  )
                    ? "· Есть новые ответы"
                    : ""}
                </span>
                <Picker
                  label="Активный профиль"
                  icon={CircleUserRound}
                  disabled={pending || toolsBusy}
                  value={owner}
                  onChange={(id) => {
                    browse(false);
                    setNotice("");
                    warn("");
                    switchProfile(id);
                    if (compact) collapse(true);
                  }}
                  options={profiles.map((p, i) => {
                    const items = all.filter((t) => t.profileId === p.id);
                    const status = items.some((t) => t.approval)
                      ? " · Запрос доступа"
                      : items.some((t) => t.unread)
                        ? " · Новый ответ"
                        : items.some((t) => t.task?.status === "running")
                          ? " · Отвечает"
                          : "";
                    return {
                      value: p.id,
                      label: i + 1 + ". " + (p.name || "Профиль") + status,
                    };
                  })}
                />
              </label>
            )}
            <button
              className="new row"
              disabled={pending || toolsBusy}
              onClick={() => {
                browse(false);
                createThread();
                if (compact) collapse(true);
              }}
            >
              <SquarePen />
              Новый чат
            </button>
            <div className="caption section-label px-3 pt-2">Беседы</div>
            <nav className="min-h-0 flex-1 overflow-auto">
              {threads
                .filter((t) => !t.archived && t.model && t.mode === remote.mode)
                .map((t) => (
                  <button
                    key={t.id}
                    disabled={toolsBusy}
                    className="row"
                    aria-current={active === t.id}
                    onClick={() => {
                      browse(false);
                      select(t.id);
                      if (compact) collapse(true);
                    }}
                  >
                    <MessageSquare />
                    {t.unread && (
                      <span className="unread" aria-label="Новый ответ" />
                    )}
                    <span className="truncate">
                      {t.mode === "project" ? "Codex · " : "Чат · "}
                      {t.messages[0]?.text || "Новый чат"}
                    </span>
                  </button>
                ))}
            </nav>
            {codex && (
              <div className="account flex flex-col gap-1">
                {notice && (
                  <p role="alert" className="caption px-3">
                    {notice}
                  </p>
                )}
                {pending ? (
                  <>
                    {adding && (
                      <p role="status" className="caption px-3">
                        Войдите в другой аккаунт ChatGPT в браузере.
                      </p>
                    )}
                    <button
                      className="row"
                      onClick={() =>
                        void (adding
                          ? accounts?.CancelAddProfile()
                          : codex.Cancel(""))
                      }
                    >
                      Отменить
                    </button>
                  </>
                ) : (
                  <>
                    {accounts && (
                      <button
                        className="row"
                        disabled={toolsBusy}
                        onClick={() => void addProfile()}
                      >
                        <UserPlus />
                        Добавить профиль
                      </button>
                    )}
                    <button
                      className="row"
                      disabled={working}
                      onClick={() => void account("connect")}
                    >
                      <Plug />
                      Обновить сессию
                    </button>
                    {remote && (
                      <button
                        className="row"
                        disabled={working}
                        onClick={() => void account("logout")}
                      >
                        <LogOut />
                        Выйти из профиля
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            <History
              remote={remote}
              disabled={pending}
              working={working}
              cover={cover}
              onSelect={() => {
                browse(false);
                if (compact) collapse(true);
              }}
            />
            <Dialog.Root onOpenChange={cover}>
              <Dialog.Trigger className="row">
                <Settings2 />
                Настройки
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="scrim fixed inset-0" />
                <Dialog.Content className="modal">
                  <Dialog.Title className="text-xl font-semibold">
                    Оформление
                  </Dialog.Title>
                  <Dialog.Description className="caption mt-1 mb-5">
                    Выберите тему Nexora Assist
                  </Dialog.Description>
                  <div className="themes">
                    {(
                      [
                        ["system", "Системная", Laptop],
                        ["light", "Светлая", Sun],
                        ["dark", "Тёмная", Moon],
                      ] as const
                    ).map(([value, label, Icon]) => (
                      <button
                        key={value}
                        className="theme-option"
                        aria-pressed={theme === value}
                        onClick={() => choose(value)}
                      >
                        <span className="swatch" aria-hidden="true">
                          {(value === "system"
                            ? ["light", "dark"]
                            : [value]
                          ).map((palette) => (
                            <span
                              key={palette}
                              data-palette={palette}
                              className="mini-chat"
                            >
                              <i />
                              <i />
                              <i />
                            </span>
                          ))}
                          {theme === value && <Check />}
                        </span>
                        <span className="theme-name">
                          <Icon />
                          {label}
                        </span>
                      </button>
                    ))}
                  </div>
                  {remote && accounts && <Notes />}
                  <Dialog.Close
                    className="icon absolute top-4 right-4"
                    aria-label="Закрыть"
                  >
                    <X />
                  </Dialog.Close>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </aside>
        )}
        <main inert={drawer} className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-3 px-5 py-3">
            <button
              className="icon"
              aria-label="Боковая панель"
              aria-expanded={!collapsed}
              title="Боковая панель (Ctrl+B)"
              onClick={() => collapse(!collapsed)}
            >
              <PanelLeft />
            </button>
            {thread.model && remote && accounts && !browsing && (
              <Picker
                label="Режим беседы"
                icon={thread.mode === "chat" ? MessageSquare : SquareTerminal}
                disabled={pending || working}
                value={thread.mode}
                onChange={() => void changeMode()}
                options={[
                  { value: "chat", label: "Чат" },
                  { value: "project", label: "Codex" },
                ]}
              />
            )}
            <strong className="truncate">
              {thread.messages[0]?.text || "Новый чат"}
            </strong>
            {!browsing && (
              <button
                className="browser-launch ml-auto"
                onClick={() => {
                  setTarget(undefined);
                  browse(true);
                }}
              >
                <Globe />
                Открыть сайт
              </button>
            )}
          </header>
          <Browser
            target={target}
            key={thread.profileId}
            profile={thread.profileId}
            visible={browsing}
            covered={covered || drawer}
            onBack={() => browse(false)}
          />
          {!browsing && (
            <>
              <section ref={viewport} className="flex-1 overflow-auto">
                {thread.cursor && (
                  <button
                    className="row"
                    disabled={working || pending}
                    onClick={() => void account("older")}
                  >
                    Загрузить предыдущие сообщения
                  </button>
                )}
                {thread.messages.length === 0 ? (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="welcome mx-auto flex min-h-full flex-col items-center justify-center px-5 py-4 text-center"
                  >
                    <div className="emblem" aria-hidden="true">
                      <svg viewBox="0 0 280 88" fill="none">
                        <path
                          d="M5 48 Q39 22 107 37 M173 55 Q240 65 275 40"
                          stroke="currentColor"
                          strokeDasharray="1 6"
                          strokeLinecap="round"
                        />
                        <g fill="currentColor">
                          <path
                            id="glint"
                            d="M0 -9Q1 -1 8 0Q1 1 0 9Q-1 1 -8 0Q-1 -1 0 -9"
                            transform="translate(78 31)"
                          />
                          <use
                            href="#glint"
                            transform="translate(163 6) scale(.58)"
                          />
                          <use
                            href="#glint"
                            transform="translate(198 43) scale(.42)"
                          />
                          <circle cx="49" cy="52" r="2" />
                          <circle cx="92" cy="66" r="1.5" />
                          <circle cx="193" cy="41" r="2" />
                        </g>
                      </svg>
                      <img src={ribbon} alt="" />
                    </div>
                    <h1 className="mt-4">О чём поговорим?</h1>
                    <p className="caption mt-2">
                      {thread.mode === "project"
                        ? "Опишите задачу для проекта"
                        : "Задайте вопрос"}
                    </p>
                  </motion.div>
                ) : (
                  <div className="content space-y-6 py-6">
                    {thread.messages.map((message) => {
                      const reply = message.id === thread.task?.id + "-reply";
                      return (
                        <Bubble
                          key={active + ":" + message.id}
                          profile={owner}
                          message={message}
                          activity={reply ? thread.activity : undefined}
                          approval={reply && !!thread.approval}
                          streaming={
                            reply &&
                            (busy || thread.task?.status === "completed")
                              ? busy
                              : undefined
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </section>
              <footer className="content py-4">
                {accounts && (thread.mode === "project" || thread.approval) && (
                  <ProjectTools
                    openSite={(url) => {
                      setTarget({ url });
                      browse(true);
                    }}
                    key={active}
                    thread={thread}
                    disabled={pending || working}
                    lock={lockTools}
                  />
                )}
                {warning && <p role="alert">{warning}</p>}
                {thread.images?.map((url, i) => (
                  <button
                    key={i}
                    aria-label="Убрать изображение"
                    onClick={() =>
                      update(active, (t) => ({
                        ...t,
                        images: t.images?.filter((_, j) => j !== i),
                      }))
                    }
                  >
                    <img className="thumb" src={url} alt="Вложение" />×
                  </button>
                ))}
                {thread.model && (
                  <div className="options chat-settings">
                    <Picker
                      label="Модель"
                      icon={Boxes}
                      disabled={working || pending}
                      value={thread.model}
                      options={(thread.models ?? [{ model: thread.model }]).map(
                        (m) => ({ value: m.model, label: m.model }),
                      )}
                      onChange={(model) =>
                        void preferences(model, "", thread.study || "off")
                      }
                    />
                    <Picker
                      label="Уровень рассуждения"
                      icon={Brain}
                      disabled={working || pending}
                      value={thread.effort ?? ""}
                      options={[
                        { value: "", label: "По умолчанию" },
                        ...(
                          thread.models?.find((m) => m.model === thread.model)
                            ?.supportedReasoningEfforts ?? []
                        ).map(({ reasoningEffort: value }) => ({
                          value,
                          label: levels[value] ?? value,
                        })),
                      ]}
                      onChange={(effort) =>
                        void preferences(
                          thread.model!,
                          effort,
                          thread.study || "off",
                        )
                      }
                    />
                    {thread.mode === "chat" && accounts && (
                      <Picker
                        label="Обучение"
                        icon={GraduationCap}
                        value={thread.study || "off"}
                        disabled={working || pending}
                        onChange={(study) =>
                          void preferences(
                            thread.model!,
                            thread.effort || "",
                            study,
                          )
                        }
                        options={[
                          { value: "off", label: "Без обучения" },
                          { value: "socratic", label: "Сократовский диалог" },
                          { value: "recall", label: "Активное вспоминание" },
                          { value: "explain", label: "Метод Фейнмана" },
                          { value: "practice", label: "Практика по шагам" },
                        ]}
                      />
                    )}
                    {busy && (
                      <button
                        className="steer"
                        title="Дополнить текущий запрос"
                        disabled={
                          steering ||
                          !thread.draft.trim() ||
                          !!thread.images?.length
                        }
                        onClick={steer}
                      >
                        <CornerDownLeft aria-hidden />
                        Уточнить
                      </button>
                    )}
                  </div>
                )}
                <div className="composer flex items-end gap-3 p-3">
                  <label
                    className="icon cursor-pointer"
                    title="Прикрепить изображение"
                  >
                    <ImagePlus />
                    <input
                      className="sr-only"
                      type="file"
                      multiple
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => {
                        if (e.target.files) void attach(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <textarea
                    onPaste={(e) => {
                      if (e.clipboardData.files.length) {
                        e.preventDefault();
                        void attach(e.clipboardData.files);
                      }
                    }}
                    aria-label="Сообщение"
                    ref={input}
                    placeholder="Напишите сообщение…"
                    rows={2}
                    maxLength={4000}
                    className="flex-1 resize-none p-2 outline-none"
                    value={thread.draft}
                    onChange={(e) => draft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && busy) stop(active);
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        submit();
                      }
                    }}
                  />
                  <button
                    className="send icon"
                    disabled={
                      !busy &&
                      (!thread.draft.trim() ||
                        pending ||
                        (!!thread.model && working))
                    }
                    aria-label={
                      busy
                        ? "Остановить"
                        : thread.task?.status === "failed"
                          ? "Повторить"
                          : "Отправить"
                    }
                    onClick={() => (busy ? stop(active) : submit())}
                  >
                    {busy ? <Square /> : <ArrowUp />}
                  </button>
                </div>
                <p className="caption mt-2 text-center">
                  {`${thread.mode === "project" ? "Codex" : "Чат"} · ${thread.model}${limit === undefined ? "" : ` · при подключении использовано ${limit}% лимита`}`}
                </p>
              </footer>
            </>
          )}
        </main>
      </div>
    </MotionConfig>
  );
}

async function mount() {
  const startup = window.go?.profiles?.Startup;
  const [profileId, appearance, profiles = []] = await Promise.all([
    startup?.Active(),
    startup?.Appearance(),
    window.go?.codex?.Accounts?.List(),
  ]);
  document.documentElement.dataset.font = appearance?.font ?? "sans";
  const state = useChat.getState();
  const owner = profileId || profiles[0]?.id;
  if (owner) state.update(state.active, (t) => ({ ...t, profileId: owner }));
  createRoot(document.getElementById("root")!).render(
    <App
      restore={!!profileId || profiles.length > 1}
      profiles={profiles}
      initialTheme={appearance?.theme ?? "system"}
    />,
  );
}

void mount().catch(() => {
  document.getElementById("root")!.textContent =
    "Не удалось загрузить профили. Перезапустите приложение.";
});
