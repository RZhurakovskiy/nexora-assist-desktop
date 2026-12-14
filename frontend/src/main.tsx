import { Browser } from "./browser/Browser";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowUp,
  ChevronRight,
  CircleHelp,
  Globe,
  Laptop,
  MessageSquare,
  Moon,
  PanelLeft,
  Settings2,
  Square,
  SquarePen,
  Sun,
  X,
} from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { send, stop, useChat } from "./store";
import { codexError, stream } from "./stream";
import { useTheme } from "./theme";
import spark from "./spark.svg";
import "./styles.css";

const prompts = ["Как работает демочат?", "Что уже можно проверить?"];
function App() {
  const { active, threads, update, select, createThread } = useChat();
  const thread = threads.find((t) => t.id === active)!;
  const busy = thread.task?.status === "running";
  const [browsing, browse] = useState(false);
  const [covered, cover] = useState(false);
  const [collapsed, collapse] = useState(false);
  const codex = window.go?.codex?.Bridge;
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [limit, setLimit] = useState<number>();
  const remote = thread.model ? thread : threads.find((t) => t.model);
  const working = threads.some((t) => t.model && t.task?.status === "running");
  async function account(action: "connect" | "logout" | "older") {
    if (!codex || pending || working) return;
    setPending(true);
    setNotice("");
    try {
      if (action === "logout") {
        await codex.Logout();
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
        const id = remote?.id ?? Math.max(...threads.map((t) => t.id)) + 1;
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
  const { theme, light, choose } = useTheme();
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const draft = (value: string) =>
    update(active, (t) => ({ ...t, draft: value }));
  const submit = () => {
    if (pending || (thread.model && working)) return;
    follow.current = true;
    void send(active, stream);
  };
  useEffect(() => {
    follow.current = true;
    if (!browsing) input.current?.focus();
  }, [active, browsing]);
  useEffect(() => {
    if (follow.current) end.current?.scrollIntoView();
  }, [thread.messages]);
  return (
    <MotionConfig reducedMotion="user">
      <div className={"shell flex h-dvh " + (light ? "light" : "")}>
        {!collapsed && (
          <aside className="flex flex-col gap-4 p-4">
            <div className="flex items-center gap-2 px-2 py-1 font-semibold">
              <img width="29" src={spark} alt="" />
              Nexora Assist
            </div>
            <button
              className="new row"
              disabled={pending}
              onClick={() => {
                browse(false);
                createThread();
              }}
            >
              <SquarePen />
              Новый чат
            </button>
            <div className="caption px-3 pt-2">Беседы</div>
            <nav className="min-h-0 flex-1 overflow-auto">
              {threads.map((t) => (
                <button
                  key={t.id}
                  className="row"
                  aria-current={active === t.id}
                  onClick={() => {
                    browse(false);
                    select(t.id);
                  }}
                >
                  <MessageSquare />
                  <span className="truncate">
                    {t.model ? "Codex · " : ""}
                    {t.messages[0]?.text || "Новый чат"}
                  </span>
                </button>
              ))}
            </nav>
            {codex && (
              <div className="flex flex-col gap-1">
                {notice && (
                  <p role="alert" className="caption px-3">
                    {notice}
                  </p>
                )}
                {pending ? (
                  <button className="row" onClick={() => void codex.Cancel("")}>
                    Отменить
                  </button>
                ) : (
                  <>
                    <button
                      className="row"
                      disabled={working}
                      onClick={() => void account("connect")}
                    >
                      {remote ? "Переподключить" : "Подключить Codex"}
                    </button>
                    {remote && (
                      <button
                        className="row"
                        disabled={working}
                        onClick={() => void account("logout")}
                      >
                        Выйти из Codex
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            <Dialog.Root onOpenChange={cover}>
              <Dialog.Trigger className="row">
                <Settings2 />
                Настройки
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 bg-black/50" />
                <Dialog.Content className={"modal " + (light ? "light" : "")}>
                  <Dialog.Title className="text-xl font-semibold">
                    Оформление
                  </Dialog.Title>
                  <Dialog.Description className="caption mt-1 mb-5">
                    Выберите тему Nexora Assist
                  </Dialog.Description>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["system", "Системная", Laptop],
                        ["light", "Светлая", Sun],
                        ["dark", "Тёмная", Moon],
                      ] as const
                    ).map(([value, label, Icon]) => (
                      <button
                        key={value}
                        className="row"
                        aria-pressed={theme === value}
                        onClick={() => choose(value)}
                      >
                        <Icon />
                        {label}
                      </button>
                    ))}
                  </div>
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
        <main className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-3 px-5 py-3">
            <button
              className="icon"
              aria-label="Боковая панель"
              onClick={() => collapse(!collapsed)}
            >
              <PanelLeft />
            </button>
            <strong className="truncate">
              {thread.messages[0]?.text || "Новый чат"}
            </strong>
            {!browsing && (
              <button
                className="browser-launch ml-auto"
                onClick={() => browse(true)}
              >
                <Globe />
                Браузер
              </button>
            )}
          </header>
          <Browser
            key={thread.profileId}
            profile={thread.profileId}
            visible={browsing}
            covered={covered}
            onBack={() => browse(false)}
          />
          {!browsing && (
            <>
              <section
                className="flex-1 overflow-auto"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  follow.current =
                    el.scrollHeight - el.scrollTop - el.clientHeight < 60;
                }}
              >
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
                    <img src={spark} width="62" alt="" />
                    <h1 className="mt-5 text-3xl font-semibold tracking-tight">
                      Добро пожаловать в Nexora
                    </h1>
                    <p className="caption mt-2">
                      {thread.model
                        ? "Задайте вопрос Codex"
                        : "Попробуйте локальный чат без подключения к ИИ"}
                    </p>
                    <div className="mt-7 flex flex-wrap justify-center gap-2">
                      {!thread.model &&
                        prompts.map((q) => (
                          <button
                            className="prompt flex items-center gap-2"
                            key={q}
                            onClick={() => {
                              draft(q);
                              input.current?.focus();
                            }}
                          >
                            <CircleHelp />
                            {q}
                            <ChevronRight />
                          </button>
                        ))}
                    </div>
                  </motion.div>
                ) : (
                  <div className="content space-y-6 py-6">
                    {thread.messages.map((message) => (
                      <div
                        key={message.id}
                        className={
                          message.role === "assistant"
                            ? "flex items-start gap-3"
                            : "user"
                        }
                      >
                        {message.role === "assistant" && (
                          <img src={spark} alt="Nexora" width="26" />
                        )}
                        <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">
                          {message.text || "…"}
                        </p>
                      </div>
                    ))}
                    <div ref={end} />
                  </div>
                )}
              </section>
              <footer className="content py-4">
                <div className="composer flex items-end gap-3 p-3">
                  <textarea
                    aria-label="Сообщение"
                    ref={input}
                    placeholder="Напишите сообщение…"
                    rows={2}
                    maxLength={4000}
                    className="flex-1 resize-none p-2 outline-none"
                    value={thread.draft}
                    onChange={(e) => draft(e.target.value)}
                    onKeyDown={(e) => {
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
                    aria-label={busy ? "Остановить" : "Отправить"}
                    onClick={() => (busy ? stop(active) : submit())}
                  >
                    {busy ? <Square /> : <ArrowUp />}
                  </button>
                </div>
                <p className="caption mt-2 text-center">
                  {thread.model
                    ? `Codex · ${thread.model}${limit === undefined ? "" : ` · при подключении использовано ${limit}% лимита`}`
                    : "Демочат · История хранится до закрытия приложения"}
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
  const profileId = await window.go?.profiles?.Startup.Active();
  const state = useChat.getState();
  if (profileId) state.update(state.active, (t) => ({ ...t, profileId }));
  createRoot(document.getElementById("root")!).render(<App />);
}

void mount();
