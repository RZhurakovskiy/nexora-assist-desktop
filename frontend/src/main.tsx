import {
  claudeAPI,
  isClaude,
  spec,
  useClaude,
  updateClaude,
  type ClaudeProfile,
} from "./claude";
import { UpdateBadge } from "./Updates";
import { ApiControls, ApiProject } from "./ApiControls";
import { ClaudePanel, Provider, type Panel } from "./ClaudePanel";
import { ChartNoAxesColumn, Settings } from "lucide-react";
import { tr, useLanguage, locale } from "./i18n";
import { ProfileName, profileName } from "./Appearance";
import { ExportChat } from "./ExportChat";
import { Picker } from "./Picker";
import { Attachments } from "./Images";
import { readSelection } from "./fileInput";
import { Cpu, Brain, GraduationCap, SquareTerminal } from "lucide-react";
const levels: Record<string, string> = {
  get none() {
    return tr("Без рассуждения");
  },
  get minimal() {
    return tr("Минимальный");
  },
  get low() {
    return tr("Низкий");
  },
  get medium() {
    return tr("Средний");
  },
  get high() {
    return tr("Высокий");
  },
  get xhigh() {
    return tr("Очень высокий");
  },
  get max() {
    return tr("Максимальный");
  },
  get ultra() {
    return tr("Ультра");
  },
  get persistent() {
    return tr("Длительный");
  },
};
import { Bubble, useReadingPosition } from "./Transcript";
import { Integrations } from "./Integrations";
import { DocumentButton } from "./DocumentViewer";
import { ProjectTools } from "./ProjectTools";
import { QuestionCard } from "./QuestionCard";
import { ThreadActions } from "./ThreadActions";
import { History, RecentThreads, type LibraryPanel } from "./History";
import { SignIn } from "./SignIn";
import { Browser } from "./browser/Browser";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import "./review/review.css";
const SettingsPage = lazy(() =>
  import("./SettingsPage").then(({ SettingsPage }) => ({
    default: SettingsPage,
  })),
);
const Review = lazy(() => import("./review/Review"));
import * as Dialog from "@radix-ui/react-dialog";
import {
  GitCompareArrows,
  Paperclip,
  WandSparkles,
  ArrowUp,
  Check,
  Plug,
  LoaderCircle,
  LogOut,
  Globe,
  MessageSquare,
  PanelLeft,
  Pencil,
  Settings2,
  Square,
  SquarePen,
  UserPlus,
  X,
} from "lucide-react";
import { connectProfile, ready, signedOut, useSessions } from "./sessions";
import { Profiles } from "./Profiles";
import { QuotaNotice, useQuotaClock } from "./Quota";
import { Welcome } from "./Welcome";
import { addFollowUp, send, stop, useChat } from "./store";
import { codexError, stream, forProfile, type Profile } from "./stream";
import { useTheme } from "./theme";

export function App({
  initialTheme,
  profiles: initialProfiles,
  blank = "",
}: {
  initialTheme: string;
  blank?: string;
  profiles: Profile[];
}) {
  useLanguage();
  const [rawProfiles, setProfiles] = useState(initialProfiles);
  const sessions = useSessions();
  const { profiles: claudes, error: claudeError } = useClaude();
  const [panel, setPanel] = useState<Panel>();
  const profiles = rawProfiles
    .filter(
      (p) =>
        !claudes.length || p.id !== blank || sessions[p.id]?.phase === "ready",
    )
    .map((p, i) => ({
      ...p,
      name: profileName(
        { ...p, name: sessions[p.id]?.profileName || p.name },
        i,
      ),
    }))
    .concat(claudes);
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
  const claude = claudes.find((p) => p.id === owner);
  const usingClaude = isClaude(owner);
  const currentApi = claude && spec(claude, thread.model);
  const [confirmLogout, confirmExit] = useState(false);
  useEffect(() => {
    if (
      !claude ||
      !thread.model ||
      !claudeAPI()?.Select ||
      claude.offline ||
      claude.selected === thread.model
    )
      return;
    const model = thread.model;
    updateClaude({ ...claude, selected: model });
    void claudeAPI()!
      .Select(owner, active, model, claude.settings?.[model] ?? {}, "")
      .catch((e) => warn(codexError(e)));
  }, [owner, active, thread.model]);
  useEffect(() => {
    if (owner && thread.model)
      localStorage.setItem("nexora.activeProfile", owner);
  }, [owner, thread.model]);
  const [editingName, editName] = useState(false);
  const currentName =
    profiles.find((p) => p.id === owner)?.name || tr("Профиль");
  function rename(name: string) {
    if (claude) updateClaude({ ...claude, name });
    setProfiles((current) =>
      current.map((p) => (p.id === owner ? { ...p, name } : p)),
    );
    useSessions.setState((state) =>
      state[owner] ? { [owner]: { ...state[owner], profileName: name } } : {},
    );
  }
  const now = useQuotaClock();
  let lastUser = thread.messages.length - 1;
  while (lastUser >= 0 && thread.messages[lastUser].role !== "user") lastUser--;
  const threads = profiles.length
    ? all.filter((t) => t.profileId === owner)
    : all;
  const busy = thread.task?.status === "running";
  const background = threads.filter(
    (t) => t.id !== active && t.task?.status === "running",
  );
  const running =
    background.find((t) => t.waiting || t.approval) ?? background[0];

  const [target, setTarget] = useState<{ url: string }>();
  const [browsing, browse] = useState(false);
  const [integrations, setIntegrations] = useState(false);
  const [covered, cover] = useState(false);
  const [library, setLibrary] = useState<LibraryPanel>();
  const settingsButton = useRef<HTMLButtonElement>(null);
  const settings = library === "settings" || library === "settingsArchive";
  function closeSettings() {
    showLibrary();
    if (compact) collapse(true);
    if (!browsing)
      requestAnimationFrame(() =>
        (settingsButton.current ?? input.current)?.focus(),
      );
  }
  function showLibrary(panel?: LibraryPanel) {
    setLibrary(panel);
    cover(!!panel);
  }
  const [compact, setCompact] = useState(window.innerWidth < 960);
  const [collapsed, collapse] = useState(window.innerWidth < 960);
  const [toolsBusy, lockTools] = useState(false);
  const [pending, setPending] = useState(false);
  const drawer = compact && !collapsed;
  useEffect(() => {
    const query = matchMedia("(width < 960px)");
    function resize() {
      setCompact(query.matches);
      if (!settings) collapse(query.matches);
    }
    function key(e: KeyboardEvent) {
      if (settings) {
        if (
          e.key === "Escape" &&
          !e.defaultPrevented &&
          !e.repeat &&
          !e.isComposing &&
          !document.querySelector('[role="dialog"], [role="listbox"]')
        ) {
          e.preventDefault();
          closeSettings();
        }
        return;
      }
      if (
        covered ||
        e.defaultPrevented ||
        e.repeat ||
        document.querySelector('[role="dialog"]')
      )
        return;
      if (e.key === "Escape" && query.matches) collapse(true);
      if (
        e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        e.code === "KeyN" &&
        thread.model &&
        !pending &&
        !toolsBusy
      ) {
        e.preventDefault();
        browse(false);
        createThread();
        if (query.matches) collapse(true);
      }
      if (e.ctrlKey && e.code === "KeyB") {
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
  }, [
    settings,
    compact,
    browsing,
    covered,
    thread.model,
    pending,
    toolsBusy,
    createThread,
  ]);
  const codex = forProfile(owner);

  const [refreshing, setRefreshing] = useState(false);
  const [refreshed, setRefreshed] = useState("");
  useEffect(() => {
    if (!refreshed) return;
    const timer = setTimeout(() => setRefreshed(""), 3000);
    return () => clearTimeout(timer);
  }, [refreshed]);
  const [notice, setNotice] = useState("");
  const remote = thread;
  const [wanted, want] = useState("");
  const wantedPhase = useSessions((state) => state[wanted]?.phase);
  function activate(id: string) {
    want("");
    browse(false);
    setNotice("");
    warn("");
    switchProfile(id);
    if (compact) collapse(true);
  }
  function pickProfile(id: string) {
    const phase = useSessions.getState()[id]?.phase;
    if (phase === "ready" || phase === "login") {
      activate(id);
      return;
    }
    want(id);
    void connectProfile(id);
  }
  useEffect(() => {
    if (!wanted || pending || toolsBusy || covered) return;
    if (wantedPhase === "ready") activate(wanted);
    else if (wantedPhase === "error" || wantedPhase === "login") want("");
  }, [wanted, wantedPhase, pending, toolsBusy, covered]);
  const accounts = window.go?.codex?.Accounts;
  const previousModes = useRef(new Map<string, number>());
  async function changeMode(preferredId?: number) {
    if (!accounts || pending || toolsBusy) return;
    const project = remote.mode !== "project";
    const mode = project ? "project" : "chat";
    previousModes.current.set(owner + remote.mode, remote.id);
    const preferred = preferredId ?? previousModes.current.get(owner + mode);
    const other =
      threads.find((t) => t.mode === mode && t.id === preferred) ??
      threads.find((t) => t.model && t.mode === mode);
    const id = other?.id ?? Math.max(...all.map((t) => t.id)) + 1;
    setPending(true);
    try {
      const state = claude
        ? {
            profileId: owner,
            model: thread.model!,
            study: claude.study,
            project,
            messages: [],
            nextCursor: "",
            conversationId: "",
          }
        : await accounts.Mode(owner, id, project);
      // События могли поступить, пока переключался режим. Оставляем живую беседу.
      if (other) select(id);
      else useChat.getState().connected(id, state);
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
  const working = toolsBusy || busy;
  const profileBusy = working || !!running;
  function showPanel(mode?: Panel) {
    setPanel(mode);
    cover(!!mode);
    want("");
  }
  function savedClaude(p: ClaudeProfile) {
    const changed =
      claude && claude.id === p.id && claude.address !== p.address;
    showPanel();
    updateClaude(p);
    if (panel === "edit" && thread.model) {
      for (const t of threads) {
        if (!t.conversationId || !p.models?.some((m) => m.id === t.model))
          update(t.id, (item) => ({ ...item, model: p.model }));
      }
      if (changed) createThread();
      if (compact) collapse(true);
    } else {
      switchProfile(p.id);
      const state = useChat.getState();
      const session = {
        profileId: p.id,
        model: p.model,
        profileName: p.name,
        messages: [],
        nextCursor: "",
        conversationId: "",
      };
      state.connected(state.active, session);
      ready(session);
      activate(p.id);
    }
  }
  async function addProfile() {
    if (blank && useSessions.getState()[blank]?.phase === "login") {
      activate(blank);
      void connectProfile(blank, true);
      return;
    }
    if (!accounts || pending || toolsBusy) return;
    setPending(true);
    want("");
    setAdding(true);
    setNotice("");
    try {
      const id = Math.max(...all.map((t) => t.id)) + 1;
      const session = await accounts.AddProfile(id);
      setProfiles(await accounts.List());
      switchProfile(session.profileId);
      useChat.getState().connected(id, session);
      ready(session);
      browse(false);
      warn("");
      if (compact) collapse(true);
    } catch (e) {
      setNotice(codexError(e, ""));
    } finally {
      setPending(false);
      setAdding(false);
    }
  }
  async function account(action: "connect" | "logout" | "older") {
    if (!codex || pending || profileBusy) return;
    setRefreshing(action === "connect");
    setRefreshed("");
    setPending(true);
    setNotice("");
    try {
      if (action === "logout") {
        await codex.Logout?.();
        if (claude) updateClaude({ ...claude, offline: true });
        want("");
        signedOut(owner);
        useChat.getState().logout();
      } else if (action === "older") {
        const page = await codex.Older!(active, thread.cursor!);
        update(active, (t) => ({
          ...t,
          messages: [...page.messages, ...t.messages],
          cursor: page.nextCursor,
        }));
      } else {
        const id = active;
        const session = await codex.Connect(id, true);
        useChat.getState().connected(id, session);
        ready(session);
        setRefreshed(owner);
      }
      browse(false);
    } catch (error) {
      setNotice(codexError(error, ""));
    } finally {
      setRefreshing(false);
      setPending(false);
    }
  }
  const { theme, choose } = useTheme(initialTheme);
  const input = useRef<HTMLTextAreaElement>(null);
  const { viewport, away, jump } = useReadingPosition(
    active,
    browsing,
    thread.messages,
    all,
    thread.messages[lastUser]?.id,
  );
  const draft = (value: string) =>
    update(active, (t) => ({ ...t, draft: value }));
  const steering = thread.steering;
  const [warning, warn] = useState("");
  const [dragging, setDragging] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const mediaOnly = currentApi && currentApi.kind !== "text";
  async function attach(files: FileList) {
    const selection = Array.from(files);
    if (!selection.length || thread.reading || steering) return;
    if (mediaOnly) {
      warn(tr("Переключитесь на текстовую модель, чтобы отправить вложение."));
      return;
    }
    const before = thread.profileId;
    const id = thread.id;
    warn("");
    update(id, (t) => ({ ...t, reading: true, fileError: undefined }));
    try {
      const data = await readSelection(
        selection,
        thread,
        !currentApi || !!currentApi.vision,
      );
      update(id, (t) =>
        t.profileId !== before || !t.reading
          ? t
          : {
              ...t,
              reading: false,
              images: data.images.length
                ? [...(t.images ?? []), ...data.images]
                : t.images,
              files: data.files.length
                ? [...(t.files ?? []), ...data.files]
                : t.files,
            },
      );
    } catch (error) {
      update(id, (t) =>
        t.profileId !== before || !t.reading
          ? t
          : {
              ...t,
              reading: false,
              fileError:
                error instanceof Error
                  ? error.message
                  : tr("Не удалось открыть файл"),
            },
      );
    }
    if (useChat.getState().active === id) input.current?.focus();
  }
  const hasInput =
    !thread.reading &&
    (!!thread.draft.trim() ||
      !!thread.images?.length ||
      !!thread.files?.length);
  async function answerQuestions(token: string, values: string[][]) {
    if (!thread.task || thread.waiting !== token || !busy) return;
    const setState = (questionState: "sending" | "failed") =>
      update(active, (t) =>
        t.waiting !== token
          ? t
          : {
              ...t,
              messages: t.messages.map((m) =>
                m.id === token ? { ...m, questionState } : m,
              ),
            },
      );
    setState("sending");
    try {
      if (!codex?.AnswerQuestions) throw Error();
      await codex.AnswerQuestions(thread.task.id, token, values);
    } catch {
      setState("failed");
    }
  }
  async function steer(answer?: { id: string; text: string }) {
    if (!codex?.Steer || !thread.task || steering || (!answer && !hasInput))
      return;
    update(active, (t) => ({ ...t, steering: true, followUpError: undefined }));
    try {
      const text = answer?.text ?? thread.draft;
      const images = answer ? undefined : thread.images;
      const files = answer ? undefined : thread.files;
      await codex.Steer(thread.task.id, text, images ?? [], files ?? []);
      addFollowUp(active, thread.task.id, text, images, answer?.id, files);
    } catch (e) {
      update(active, (t) => ({ ...t, followUpError: codexError(e) }));
    } finally {
      update(active, (t) => ({ ...t, steering: false }));
    }
  }
  const submit = () => {
    if (thread.waiting || steering || !hasInput) return;
    if (busy) {
      if (thread.model && !usingClaude) void steer();
      return;
    }
    if (pending || (thread.model && working)) return;
    if (claude && thread.mode === "project" && !thread.folder) {
      warn(tr("Выберите папку проекта"));
      return;
    }
    if (mediaOnly && (thread.files?.length || thread.images?.length)) {
      warn(tr("Переключитесь на текстовую модель, чтобы отправить вложение."));
      return;
    }
    if (currentApi && !currentApi.vision && thread.images?.length) {
      warn(tr("Модель не поддерживает анализ изображений."));
      return;
    }
    void send(active, stream);
  };
  useEffect(() => {
    if (!browsing) input.current?.focus();
  }, [active, browsing, !!thread.model]);

  const dialog = panel && (
    <ClaudePanel
      mode={panel}
      profile={panel === "edit" || panel === "usage" ? claude : undefined}
      close={() => showPanel()}
      save={savedClaude}
      chatGPT={() => void addProfile()}
    />
  );
  if (!thread.model)
    return (
      <>
        {dialog}
        <SignIn
          addClaude={
            claudeAPI() ? () => showPanel(claude ? "edit" : "first") : undefined
          }
          storageError={claudeError}
          now={now}
          owner={owner}
          profiles={profiles}
          switchProfile={pickProfile}
          wanted={wanted}
        />
      </>
    );
  return (
    <>
      {dialog}
      {settings && (
        <Suspense fallback={<p role="status">{tr("Загрузка…")}</p>}>
          <SettingsPage
            theme={theme}
            choose={choose}
            close={closeSettings}
            owner={owner}
            name={currentName}
            rename={rename}
            memory={!!accounts && !usingClaude}
            archive={
              codex?.BrowseHistory
                ? () => showLibrary("settingsArchive")
                : undefined
            }
            pending={pending}
            integrations={
              !usingClaude && !browsing && accounts?.Integrations
                ? () => setIntegrations(true)
                : undefined
            }
          />
        </Suspense>
      )}
      <div className="shell flex h-dvh" hidden={settings}>
        {drawer && (
          <button
            className="scrim fixed inset-0"
            aria-label={tr("Закрыть меню")}
            onClick={() => collapse(true)}
          />
        )}
        {!collapsed && (
          <aside id="sidebar" className="flex flex-col gap-4 p-4">
            {compact && (
              <button
                className="icon ml-auto"
                autoFocus
                aria-label={tr("Скрыть панель")}
                onClick={() => collapse(true)}
              >
                <X />
              </button>
            )}
            {!!profiles.length && (
              <div className="account-list">
                <div className="account-list-top">
                  <span>{tr("Аккаунты")}</span>
                  <Dialog.Root
                    key={owner}
                    open={editingName}
                    onOpenChange={(open) => {
                      editName(open);
                      cover(open);
                    }}
                  >
                    <Dialog.Trigger
                      className="profile-edit"
                      disabled={
                        pending ||
                        toolsBusy ||
                        sessions[owner]?.phase !== "ready"
                      }
                      title={
                        tr("Переименовать профиль «") +
                        currentName +
                        (locale() === "ru" ? "»" : "”")
                      }
                    >
                      <Pencil aria-hidden /> {tr("Переименовать")}
                    </Dialog.Trigger>
                    <Dialog.Portal>
                      <Dialog.Overlay className="scrim fixed inset-0" />
                      <Dialog.Content className="modal profile-editor">
                        <Dialog.Title className="text-xl font-semibold">
                          {tr("Переименовать профиль")}
                        </Dialog.Title>
                        <Dialog.Description className="caption mt-2">
                          {tr(
                            "Имя изменится только в Nexora на этом компьютере.",
                          )}
                        </Dialog.Description>
                        <ProfileName
                          id={owner}
                          name={currentName}
                          rename={(value) => {
                            rename(value);
                            editName(false);
                            cover(false);
                          }}
                        />
                        <Dialog.Close
                          className="icon absolute top-4 right-4"
                          aria-label={tr("Закрыть")}
                        >
                          <X />
                        </Dialog.Close>
                      </Dialog.Content>
                    </Dialog.Portal>
                  </Dialog.Root>
                </div>
                {claudeError && (
                  <p role="alert">
                    {tr(
                      "Не удалось прочитать или сохранить данные API-профиля.",
                    )}
                  </p>
                )}
                <Profiles
                  profiles={profiles}
                  now={now}
                  owner={owner}
                  disabled={pending || toolsBusy}
                  onChange={pickProfile}
                  onUsage={() => showPanel("usage")}
                  wanted={wanted}
                />
              </div>
            )}
            <button
              className="new row"
              disabled={pending || toolsBusy}
              onClick={() => {
                browse(false);
                createThread();
                if (claude) {
                  const t = useChat.getState();
                  t.update(t.active, (v) => ({
                    ...v,
                    folder: undefined,
                    model: v.mode === "chat" ? claude.model : v.model,
                  }));
                }
                if (compact) collapse(true);
              }}
            >
              <SquarePen />
              {tr("Новый чат")}
            </button>
            <div className="caption section-label px-3 pt-2">
              {tr("Беседы")}
            </div>
            <nav className="min-h-0 flex-1 overflow-auto">
              {threads
                .filter((t) => t.model && t.mode === remote.mode)
                .map((t) => (
                  <div className="thread-item" key={t.id}>
                    <button
                      disabled={toolsBusy || pending}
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
                        <span
                          className="unread"
                          aria-label={tr("Новый ответ")}
                        />
                      )}
                      <span className="truncate">
                        {t.mode === "project"
                          ? "Nexora Code · "
                          : tr("Чат ·") + " "}
                        {t.messages[0]?.text ||
                          t.messages[0]?.attachments?.[0]?.name ||
                          (t.messages[0]?.images?.length
                            ? tr("Изображение")
                            : tr("Новый чат"))}
                      </span>
                    </button>
                    {accounts && t.messages.length > 0 && (
                      <ThreadActions
                        thread={t}
                        disabled={pending || profileBusy}
                        cover={cover}
                      />
                    )}
                  </div>
                ))}
              {!library &&
                !refreshing &&
                !usingClaude &&
                accounts?.BrowseHistory && (
                  <RecentThreads
                    key={JSON.stringify([owner, remote.mode, remote.folder])}
                    owner={owner}
                    disabled={pending || profileBusy}
                    pending={setPending}
                    onError={setNotice}
                    onSelect={() => {
                      browse(false);
                      if (compact) collapse(true);
                    }}
                  />
                )}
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
                    {refreshing && (
                      <div role="status" className="session-refresh">
                        <LoaderCircle
                          aria-hidden
                          className="motion-safe:animate-spin"
                        />{" "}
                        {tr("Обновляем сессию…")}
                      </div>
                    )}
                    {adding && (
                      <p role="status" className="caption px-3">
                        {tr("Войдите в другой аккаунт ChatGPT в браузере.")}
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
                      {tr("Отменить")}
                    </button>
                  </>
                ) : (
                  <>
                    {accounts && (
                      <button
                        className="row add-profile"
                        disabled={toolsBusy}
                        onClick={() =>
                          claudeAPI() ? showPanel("add") : void addProfile()
                        }
                      >
                        <UserPlus />
                        {tr("Добавить профиль")}
                      </button>
                    )}
                    {usingClaude ? (
                      <>
                        <button
                          className="row"
                          disabled={profileBusy}
                          onClick={() => showPanel("usage")}
                        >
                          <ChartNoAxesColumn />
                          {tr("Расход токенов")}
                        </button>
                        <button
                          className="row"
                          disabled={profileBusy}
                          onClick={() => showPanel("edit")}
                        >
                          <Settings />
                          {tr("Настроить подключение")}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="row"
                          disabled={profileBusy}
                          onClick={() => void account("connect")}
                        >
                          {refreshed === owner && owner ? (
                            <>
                              <Check />
                              <span role="status">
                                {tr("Сессия обновлена")}
                              </span>
                            </>
                          ) : (
                            <>
                              <Plug />
                              {tr("Обновить сессию")}
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
            <History
              remote={remote}
              disabled={pending}
              working={profileBusy}
              panel={library}
              navigate={showLibrary}
              onSelect={() => {
                browse(false);
                if (compact) collapse(true);
              }}
            />
            <button
              className="row"
              ref={settingsButton}
              onClick={() => showLibrary("settings")}
            >
              <Settings2 />
              {!settings && <UpdateBadge />}
              {tr("Настройки")}
            </button>
            {codex && (
              <div className="logout-block">
                <button
                  className="row"
                  disabled={pending || profileBusy}
                  onClick={() => confirmExit(true)}
                >
                  <LogOut />
                  {tr("Выйти из профиля")}
                </button>
              </div>
            )}
            <Dialog.Root open={confirmLogout} onOpenChange={confirmExit}>
              <Dialog.Portal>
                <Dialog.Overlay className="scrim fixed inset-0" />
                <Dialog.Content className="modal provider-panel">
                  <Dialog.Title className="text-xl font-semibold">
                    {tr("Выйти из профиля")}?
                  </Dialog.Title>
                  <Dialog.Description className="caption my-4">
                    {currentName} ·{" "}
                    {claude
                      ? tr(
                          "Ключ будет удалён с устройства. История сохранится.",
                        )
                      : tr("История сохранится.")}
                  </Dialog.Description>
                  <div className="provider-submit">
                    <Dialog.Close className="row">{tr("Отмена")}</Dialog.Close>
                    <button
                      className="row new"
                      disabled={pending || profileBusy}
                      onClick={() => {
                        confirmExit(false);
                        void account("logout");
                      }}
                    >
                      {tr("Выйти")}
                    </button>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          </aside>
        )}
        <main
          inert={drawer}
          className="flex min-w-0 flex-1 flex-col"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = mediaOnly ? "none" : "copy";
            if (!browsing && !mediaOnly) setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setDragging(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(false);
            if (!browsing) void attach(e.dataTransfer.files);
          }}
        >
          <header className="flex items-center gap-3 px-5 py-3">
            <button
              className="icon"
              aria-label={tr("Боковая панель")}
              aria-expanded={!collapsed}
              title={tr("Боковая панель (Ctrl+B)")}
              onClick={() => collapse(!collapsed)}
            >
              <PanelLeft />
            </button>
            {thread.model && remote && accounts && !browsing && (
              <div
                className="mode-switch"
                role="group"
                aria-label={tr("Режим беседы")}
                data-mode={thread.mode}
              >
                {(["chat", "project"] as const).map((mode) => {
                  const Icon = mode === "chat" ? MessageSquare : SquareTerminal;
                  return (
                    <button
                      key={mode}
                      title={
                        usingClaude && mode === "project" && !currentApi?.tools
                          ? tr(
                              "Для Nexora Code нужна модель с поддержкой инструментов.",
                            )
                          : undefined
                      }
                      aria-pressed={thread.mode === mode}
                      disabled={
                        pending ||
                        toolsBusy ||
                        (usingClaude &&
                          mode === "project" &&
                          !currentApi?.tools)
                      }
                      onClick={() => {
                        if (mode !== thread.mode) void changeMode();
                      }}
                    >
                      <Icon aria-hidden />
                      {mode === "chat" ? tr("Чат") : "Nexora Code"}
                    </button>
                  );
                })}
              </div>
            )}
            {collapsed && !!profiles.length && (
              <span className="header-provider" title={currentName}>
                <Provider id={owner} />
                <span className="truncate">· {currentName}</span>
              </span>
            )}
            {!browsing && (
              <div className="ml-auto flex items-center gap-2">
                {!usingClaude && (
                  <Integrations
                    owner={owner}
                    open={integrations}
                    cover={(open) => {
                      setIntegrations(open);
                      cover(open || settings);
                    }}
                  />
                )}
                {!usingClaude &&
                  thread.mode === "chat" &&
                  accounts?.PickDocument && (
                    <DocumentButton key={owner} owner={owner} />
                  )}
                {!usingClaude && thread.mode === "project" && accounts && (
                  <Dialog.Root key={"review-" + active} onOpenChange={cover}>
                    <Dialog.Trigger
                      className="review-trigger"
                      title={tr("Изменения проекта")}
                      aria-label={tr("Изменения проекта")}
                      disabled={pending || toolsBusy}
                    >
                      <GitCompareArrows />
                      <span>{tr("Изменения")}</span>
                    </Dialog.Trigger>
                    <Dialog.Portal>
                      <Dialog.Overlay className="fixed inset-0 bg-black/35" />
                      <Dialog.Content
                        className="review-drawer"
                        aria-describedby={undefined}
                      >
                        <Dialog.Title className="sr-only">
                          {tr("Изменения проекта")}
                        </Dialog.Title>
                        <Suspense
                          fallback={
                            <p className="p-5">{tr("Загружаем просмотр…")}</p>
                          }
                        >
                          <Review thread={thread} busy={profileBusy} />
                        </Suspense>
                      </Dialog.Content>
                    </Dialog.Portal>
                  </Dialog.Root>
                )}
                {thread.messages.length > 0 && (
                  <ExportChat
                    key={active}
                    thread={thread}
                    disabled={pending || working}
                    cover={cover}
                  />
                )}
                <button
                  className="browser-launch"
                  title={tr("Открыть сайт")}
                  aria-label={tr("Открыть сайт")}
                  onClick={() => {
                    setTarget(undefined);
                    browse(true);
                  }}
                >
                  <Globe />
                  <span>{tr("Открыть сайт")}</span>
                </button>
              </div>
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
              <div className="relative min-h-0 flex-1">
                <section ref={viewport} className="h-full overflow-auto">
                  {thread.cursor && (
                    <button
                      className="row"
                      disabled={profileBusy || pending}
                      onClick={() => void account("older")}
                    >
                      {tr("Загрузить предыдущие сообщения")}
                    </button>
                  )}
                  {thread.messages.length === 0 ? (
                    <Welcome project={thread.mode === "project"} />
                  ) : (
                    <div className="content space-y-3 py-6">
                      {thread.messages.map((message, index) => {
                        if (message.questions?.length) {
                          return (
                            <QuestionCard
                              key={active + ":" + message.id}
                              message={message}
                              past={index < lastUser}
                              live={busy}
                              disabled={
                                !!(
                                  pending ||
                                  (thread.waiting &&
                                    message.id !== thread.waiting) ||
                                  steering ||
                                  toolsBusy
                                )
                              }
                              onAnswer={(text, values) => {
                                if (message.requiresAnswer) {
                                  void answerQuestions(message.id, values);
                                  return;
                                }
                                const answer = { id: message.id, text };
                                if (busy) void steer(answer);
                                else void send(active, stream, { answer });
                              }}
                            />
                          );
                        }
                        const reply = message.id === thread.task?.id + "-reply";
                        if (
                          reply &&
                          thread.waiting &&
                          !message.text &&
                          !message.diff &&
                          !message.actions?.length
                        )
                          return null;
                        return (
                          <Bubble
                            key={active + ":" + message.id}
                            profile={owner}
                            folder={thread.folder}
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
                {away && (
                  <button className="jump-latest" onClick={jump}>
                    <ArrowUp className="rotate-180" aria-hidden />
                    {tr("К последним")}
                  </button>
                )}
              </div>
              <footer className="content py-4">
                <QuotaNotice key={owner} owner={owner} now={now} />
                {claude && thread.mode === "project" && (
                  <ApiProject t={thread} warn={warn} />
                )}
                {claude && thread.pendingMedia && (
                  <button
                    type="button"
                    className="row"
                    disabled={working}
                    onClick={() =>
                      void send(active, stream, { resume: thread.pendingMedia })
                    }
                  >
                    {tr("Получить результат")}
                  </button>
                )}
                {!usingClaude &&
                  accounts &&
                  (thread.mode === "project" || thread.approval) && (
                    <ProjectTools
                      profileName={currentName}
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
                {running && (
                  <button
                    className="background-answer"
                    disabled={pending || toolsBusy}
                    onClick={() => {
                      if (thread.mode !== running.mode)
                        void changeMode(running.id);
                      else select(running.id);
                    }}
                  >
                    <span>
                      {running.mode === "project" ? "Nexora Code" : tr("Чат")} ·{" "}
                      {running.approval
                        ? tr("Ждёт разрешения")
                        : running.waiting
                          ? tr("Ждёт ответа")
                          : tr("Ответ в процессе")}
                    </span>
                    <span>{tr("Вернуться к ответу ↑")}</span>
                  </button>
                )}
                {steering && (
                  <p className="caption" role="status">
                    {tr("Отправляем дополнение…")}
                  </p>
                )}
                {thread.followUpError && (
                  <p role="alert">
                    {tr("Приём дополнения не подтверждён.")}{" "}
                    {thread.followUpError}
                  </p>
                )}
                {warning && <p role="alert">{warning}</p>}
                {thread.reading && (
                  <p role="status" className="caption">
                    {tr("Читаю файлы…")}
                  </p>
                )}
                {thread.fileError && (
                  <p role="alert" className="file-error">
                    {thread.fileError}
                    <button
                      type="button"
                      className="icon"
                      aria-label={tr("Закрыть")}
                      onClick={() =>
                        update(active, (t) => ({ ...t, fileError: undefined }))
                      }
                    >
                      <X />
                    </button>
                  </p>
                )}
                <Attachments
                  files={thread.files}
                  removeFile={(i) =>
                    update(active, (t) => ({
                      ...t,
                      files: t.files?.filter((_, j) => i !== j),
                      fileError: undefined,
                    }))
                  }
                  images={thread.images}
                  remove={(i) =>
                    update(active, (t) => ({
                      ...t,
                      images: t.images?.filter((_, j) => j !== i),
                    }))
                  }
                />
                <div className="composer" data-drop={dragging}>
                  <textarea
                    onPaste={(e) => {
                      if (e.clipboardData.files.length) {
                        e.preventDefault();
                        void attach(e.clipboardData.files);
                      }
                    }}
                    aria-label={tr("Сообщение")}
                    ref={input}
                    placeholder={
                      thread.waiting
                        ? tr(
                            "Ответьте в карточке выше. Здесь можно оставить черновик…",
                          )
                        : thread.generateImage
                          ? tr("Опишите изображение, которое хотите создать…")
                          : usingClaude
                            ? tr("Сообщение…")
                            : tr("Сообщение для ChatGPT…")
                    }
                    rows={2}
                    maxLength={4000}
                    className="block w-full resize-none outline-none"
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
                  <div className="compose-controls">
                    {!mediaOnly && (
                      <>
                        <button
                          type="button"
                          className="icon"
                          disabled={thread.reading || steering}
                          aria-label={tr("Прикрепить файл")}
                          title={tr("Прикрепить файл")}
                          onClick={() => chooser.current?.click()}
                        >
                          <Paperclip />
                        </button>
                        <input
                          hidden
                          ref={chooser}
                          type="file"
                          multiple
                          onChange={(e) => {
                            if (e.target.files) void attach(e.target.files);
                            e.target.value = "";
                          }}
                        />
                      </>
                    )}
                    {!usingClaude && (
                      <button
                        type="button"
                        className="generate-toggle"
                        aria-pressed={!!thread.generateImage}
                        disabled={working || pending}
                        title={tr("Создать изображение")}
                        aria-label={tr("Создать изображение")}
                        onClick={() => {
                          update(active, (t) => ({
                            ...t,
                            generateImage: !t.generateImage,
                          }));
                          input.current?.focus();
                        }}
                      >
                        <WandSparkles size={18} />
                        {thread.generateImage && (
                          <span>{tr("Изображение")}</span>
                        )}
                      </button>
                    )}
                    {claude ? (
                      <ApiControls
                        key={active}
                        p={claude}
                        t={thread}
                        disabled={pending || working}
                        warn={warn}
                      />
                    ) : (
                      thread.model && (
                        <div className="options chat-settings">
                          <Picker
                            label={tr("Модель")}
                            icon={Cpu}
                            disabled={working || pending}
                            value={thread.model}
                            options={(
                              thread.models ?? [{ model: thread.model }]
                            ).map((m) => ({ value: m.model, label: m.model }))}
                            onChange={(model) =>
                              void preferences(model, "", thread.study || "off")
                            }
                          />
                          <Picker
                            label={tr("Уровень рассуждения")}
                            icon={Brain}
                            disabled={working || pending}
                            value={thread.effort ?? ""}
                            options={[
                              { value: "", label: tr("По умолчанию") },
                              ...(
                                thread.models?.find(
                                  (m) => m.model === thread.model,
                                )?.supportedReasoningEfforts ?? []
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
                              label={tr("Обучение")}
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
                                { value: "off", label: tr("Без обучения") },
                                {
                                  value: "socratic",
                                  label: tr("Сократовский диалог"),
                                },
                                {
                                  value: "recall",
                                  label: tr("Активное вспоминание"),
                                },
                                {
                                  value: "explain",
                                  label: tr("Метод Фейнмана"),
                                },
                                {
                                  value: "practice",
                                  label: tr("Практика по шагам"),
                                },
                              ]}
                            />
                          )}
                        </div>
                      )
                    )}
                    {busy && (
                      <button
                        className="icon stop"
                        aria-label={tr("Остановить")}
                        onClick={() => stop(active)}
                      >
                        <Square />
                      </button>
                    )}
                    <button
                      className="send icon"
                      title={
                        thread.waiting
                          ? tr("Ответьте в карточке вопроса")
                          : busy
                            ? usingClaude
                              ? tr("Ответ в процессе")
                              : tr("Дополнить текущую задачу · Enter")
                            : tr("Отправить · Enter")
                      }
                      disabled={
                        busy
                          ? usingClaude ||
                            !!thread.waiting ||
                            steering ||
                            !thread.model ||
                            !hasInput
                          : steering ||
                            !hasInput ||
                            pending ||
                            (!!thread.model && working)
                      }
                      aria-label={
                        busy
                          ? usingClaude
                            ? tr("Ответ в процессе")
                            : tr("Дополнить текущую задачу")
                          : thread.task?.status === "failed"
                            ? tr("Повторить")
                            : tr("Отправить")
                      }
                      onClick={submit}
                    >
                      <ArrowUp />
                    </button>
                  </div>
                </div>
              </footer>
            </>
          )}
        </main>
      </div>
    </>
  );
}
