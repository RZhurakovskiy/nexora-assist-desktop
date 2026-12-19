import { tr } from "./i18n";
import { localPreview } from "./browser/address";
import type { Source, Connection, ProjectSelection } from "./stream";
import { create } from "zustand";

import type {
  Attachment,
  Conversation,
  Message,
  Task,
} from "./shared/contracts";

type Mode = "chat" | "project" | `dot:${string}`;
export type Thread = Conversation & {
  conversationId?: string;
  followUpError?: string;
  generateImage?: boolean;
  media?: string;
  mediaSize?: string;
  seconds?: string;
  pendingMedia?: string;
  steering?: boolean;
  waiting?: string;
  detected?: ProjectSelection;
  folder?: string;
  defaultFolder?: boolean;
  skills?: string[];
  skill?: string;
  approval?: { label: string; reason: string; token: string };
  study?: string;
  preview?: { url?: string; error?: string; launching?: boolean };
  unread?: boolean;
  model?: string;
  models?: Connection["models"];
  effort?: string;
  images?: string[];
  files?: Attachment[];
  reading?: boolean;
  fileError?: string;
  cursor?: string;
  draft: string;
  mode: Mode;
  parked: Map<Mode, string>;
  task?: Task;
  activity?: { since: number; label: string };
};
let nextTask = 0;
const empty = (id: number): Thread => ({
  id,
  draft: "",
  mode: "chat",
  parked: new Map(),
  messages: [],
  profileId: "",
});

type State = {
  access: Record<string, boolean>;
  setAccess: (owner: string, enabled: boolean) => void;
  threads: Thread[];
  last: Record<string, number>;
  switchProfile: (profile: string) => void;
  active: number;
  select: (id: number) => void;
  switchMode: (mode: Mode) => void;
  createThread: (action?: "replaceProject") => void;
  connected: (id: number, session: Connection, background?: boolean) => void;
  logout: () => void;
  remove: (ids: number[]) => void;
  update: (id: number, mutate: (thread: Thread) => Thread) => void;
};

export const useChat = create<State>((set, get) => ({
  access: {},
  setAccess: (owner, enabled) =>
    set(({ access }) => ({ access: { ...access, [owner]: enabled } })),
  threads: [empty(1)],
  active: 1,
  last: {},
  select: (active) =>
    set(({ threads }) => ({
      active,
      threads: threads.map((t) =>
        t.id === active && t.unread ? { ...t, unread: false } : t,
      ),
    })),
  switchProfile: (profile) => {
    const { active, threads, last, select } = get();
    const current = threads.find((t) => t.id === active)!;
    if (current.profileId === profile) return;
    const candidates = threads.filter((t) => t.profileId === profile);
    const next =
      candidates.find((t) => t.id === last[profile]) ?? candidates[0];
    set({ last: { ...last, [current.profileId]: active } });
    if (next) select(next.id);
    else {
      const id = Math.max(...threads.map((t) => t.id)) + 1;
      set({
        active: id,
        threads: [{ ...empty(id), profileId: profile }, ...threads],
      });
    }
  },
  connected: (id, session, background = false) =>
    set(({ threads }) => {
      const previous = threads.find((t) => t.id === id);
      const next: Thread = {
        ...empty(id),
        folder: session.folder,
        pendingMedia: session.pendingMedia,
        defaultFolder: session.defaultFolder,
        mode: session.project ? "project" : "chat",
        study: session.study,
        effort: session.effort,
        profileId: session.profileId,
        conversationId: session.conversationId,
        model: session.model,
        models: session.models,
        images:
          previous?.profileId === session.profileId
            ? previous.images
            : undefined,
        files:
          previous?.profileId === session.profileId
            ? previous.files
            : undefined,
        cursor: session.nextCursor,
        messages: session.messages,
        detected:
          previous?.folder === session.folder ? previous?.detected : undefined,
        draft: previous?.draft ?? "",
      };
      return {
        ...(background ? {} : { active: id }),
        threads: [next, ...threads.filter((t) => t.id !== id)],
      };
    }),
  remove: (ids) =>
    set(({ threads, active }) => {
      const current = threads.find((t) => t.id === active)!;
      const rest = threads.filter((t) => !ids.includes(t.id));
      if (!ids.includes(active)) return { threads: rest };
      const next = rest.find(
        (t) => t.profileId === current.profileId && t.mode === current.mode,
      );
      if (next) return { threads: rest, active: next.id };
      const id = Math.max(...threads.map((t) => t.id)) + 1;
      return {
        threads: [
          {
            ...empty(id),
            profileId: current.profileId,
            mode: current.mode,
            model: current.model,
            models: current.models,
            effort: current.effort,
            study: current.study,
            folder: current.folder,
            defaultFolder: current.defaultFolder,
          },
          ...rest,
        ],
        active: id,
      };
    }),
  logout: () =>
    set(({ threads, active }) => {
      const owner = threads.find((t) => t.id === active)!.profileId;
      const remaining = threads.filter((t) => t.profileId !== owner);
      const id = Math.max(...threads.map((t) => t.id)) + 1;
      return {
        threads: [{ ...empty(id), profileId: owner }, ...remaining],
        active: id,
      };
    }),
  switchMode: (mode) => {
    const { active, update } = get();
    update(active, (thread) => {
      if (thread.mode === mode || thread.task?.status === "running")
        return thread;
      const parked = new Map(thread.parked);
      if (thread.draft) parked.set(thread.mode, thread.draft);
      const draft = parked.get(mode) ?? "";
      parked.delete(mode);
      return { ...thread, mode, draft, parked };
    });
  },
  createThread: (action) =>
    set(({ threads, active: previous }) => {
      const active = Math.max(...threads.map((t) => t.id)) + 1;
      const parent = threads.find((t) => t.id === previous)!;
      const keep =
        action === "replaceProject" && parent.mode === "project"
          ? threads.filter(
              (t) => t.profileId !== parent.profileId || t.mode !== "project",
            )
          : threads;
      return {
        threads: [
          {
            ...empty(active),
            profileId: parent.profileId,
            mode: parent.mode,
            folder: parent.folder,
            defaultFolder: parent.defaultFolder,
            skills: parent.skills,
            study: parent.study,
            model: parent.model,
            models: parent.models,
            effort: parent.effort,
          },
          ...keep,
        ],
        active,
      };
    }),
  update: (id, mutate) =>
    set(({ threads }) => ({
      threads: threads.map((t) => (t.id === id ? mutate(t) : t)),
    })),
}));

const requests = new Map<
  number,
  {
    controller: AbortController;
    taskId: string;
    split: (messages: Message[], index: number) => number;
  }
>();

export function projectSelected(id: number, selection: ProjectSelection) {
  useChat.setState(({ threads }) => {
    const origin = threads.find((t) => t.id === id);
    if (!origin) return { threads };
    return {
      threads: threads.map((t) => {
        if (
          t.mode !== "project" ||
          t.profileId !== origin.profileId ||
          (selection.pending && t.id !== id)
        )
          return t;
        const detected =
          t.id === id && selection.options?.length ? selection : undefined;
        // Пока ответ продолжается, папка доступна только для просмотра.
        if (
          selection.pending ||
          (t.folder === selection.folder &&
            t.defaultFolder === selection.defaultFolder)
        )
          return { ...t, detected };
        return {
          ...t,
          folder: selection.folder,
          defaultFolder: selection.defaultFolder,
          detected,
          skills: undefined,
          skill: undefined,
          preview: undefined,
        };
      }),
    };
  });
}
export function addFollowUp(
  id: number,
  taskId: string,
  text: string,
  images?: string[],
  questionId?: string,
  files?: Attachment[],
) {
  useChat.getState().update(id, (t) => {
    let index = t.messages.findIndex((m) => m.id === taskId + "-reply");
    if (index < 0) return t;
    const messages = t.messages.slice();
    if (questionId) {
      const question = messages.findIndex(
        (m) => m.id === questionId && m.questions?.length,
      );
      if (question < 0) return t;
      messages[question] = { ...messages[question], questionState: "sent" };
    }
    const request = requests.get(id);
    if (request?.taskId === taskId) index = request.split(messages, index);
    else index++;
    const previous = messages[index - 1];
    const acceptedAdditions = (previous?.acceptedAdditions ?? 0) + 1;
    if (previous?.acceptedAdditions)
      messages[index - 1] = { ...previous, acceptedAdditions: undefined };
    messages.splice(index, 0, {
      acceptedAdditions,
      id: taskId + "-follow-" + index,
      text,
      images,
      role: "user",
      attachments: files ?? [],
    });
    return {
      ...t,
      messages,
      draft: !questionId && t.draft === text ? "" : t.draft,
      images: !questionId && t.images === images ? undefined : t.images,
      files: !questionId && t.files === files ? undefined : t.files,
    };
  });
}
export function stop(id: number) {
  requests.get(id)?.controller.abort();
}

export async function send(
  id: number,
  source: Source,
  options: {
    resume?: string;
    launch?: boolean;
    answer?: { id: string; text: string };
  } = {},
) {
  const { threads, update } = useChat.getState();
  const t = threads.find((item) => item.id === id);
  const { launch, answer: choice } = options;
  if (!t || t.task?.status === "running") return;
  if (launch && (!t.model || t.mode !== "project")) return;
  if (
    choice &&
    !t.messages.some(
      (m) =>
        m.id === choice.id &&
        !m.requiresAnswer &&
        m.questions?.length &&
        m.questionState !== "sent",
    )
  )
    return;
  const keepDraft = launch || !!choice || !!options.resume;
  const generateImage = !keepDraft && !!t.generateImage;
  const text = options.resume
    ? tr("Получить результат")
    : launch
      ? "Запусти локальный сайт текущего проекта. Проверь доступность и верни точный URL с localhost или 127.0.0.1 и портом. Системный браузер не открывай. Если запуск не удался, сообщи причину."
      : (choice?.text.trim() ?? t.draft.trim());
  const images = keepDraft ? undefined : t.images;
  const files = keepDraft ? undefined : t.files;
  if ((!keepDraft && t.reading) || (!text && !images?.length && !files?.length))
    return;
  const controller = new AbortController();
  const task: Task = {
    id: Date.now() + "-" + ++nextTask,
    threadId: id,
    status: "running",
  };
  const user: Message = {
    id: task.id + "-user",
    role: "user",
    images,
    text,
    attachments: files ?? [],
  };
  const since = Date.now();
  const answer: Message = {
    id: task.id + "-reply",
    role: "assistant",
    text: "",
    attachments: [],
  };
  const start = choice
    ? t.messages.map((m): Message =>
        m.id === choice.id ? { ...m, questionState: "sending" } : m,
      )
    : t.messages;
  let shown = "";
  let prefix = "";
  requests.set(id, {
    controller,
    taskId: task.id,
    split(list, index) {
      // Берём и текст, который ещё не попал в кадр интерфейса.
      if (!shown) return index;
      prefix += shown;
      list.splice(index, 0, {
        id: answer.id + "-part-" + index,
        role: "assistant",
        text: shown,
        attachments: [],
      });
      shown = "";
      list[index + 1] = { ...list[index + 1], text: "" };
      return index + 1;
    },
  });
  update(id, (item) => ({
    ...item,
    followUpError: undefined,
    generateImage: keepDraft && item.generateImage,
    draft: keepDraft ? item.draft : "",
    images: keepDraft ? item.images : undefined,
    files: keepDraft ? item.files : undefined,
    fileError: undefined,
    preview: launch ? { launching: true } : item.preview,
    task,
    activity: { since, label: tr("Готовлю ответ") },
    messages: [...start, user, answer],
  }));
  let label = tr("Готовлю ответ");
  let actions: string[] = [];
  let frame: ReturnType<typeof setTimeout> | undefined;
  const messages = (item: Thread, status?: Task["status"]) => {
    const list = item.messages.map((m): Message => {
      if (status && m.id === item.waiting)
        return { ...m, questionState: "closed" };
      if (choice && status && m.id === choice.id && m.questionState !== "sent")
        return {
          ...m,
          questionState: status === "completed" ? "sent" : "failed",
        };
      return m.id === answer.id ? { ...answer, text: shown, actions } : m;
    });
    if (
      status === "completed" &&
      !shown &&
      !answer.generated?.length &&
      !answer.documents?.length &&
      !actions.length &&
      !answer.diff &&
      list.at(-2)?.questions &&
      list.at(-1)?.id === answer.id
    )
      list.pop();
    return list;
  };
  let result: Awaited<ReturnType<Source>>;
  try {
    result = await source(
      {
        threadId: id,
        taskId: task.id,
        generateImage,
        media: t.media,
        mediaSize: t.mediaSize,
        seconds: t.seconds,
        resume: options.resume,
        text,
        skill: keepDraft ? undefined : t.skill,
        fullAccess:
          t.mode === "project" &&
          useChat.getState().access[t.profileId] === true,
        project: t.mode === "project",
        model: t.model,
        effort: t.effort,
        images,
        attachments: files,
        profileId: t.model ? t.profileId : undefined,
      },
      (chunk, replace, action, approval) => {
        if (action === "generation") {
          const image = JSON.parse(chunk);
          const list = answer.generated ?? [];
          answer.generated = list.some((i) => i.id === image.id)
            ? list.map((i) => (i.id === image.id ? image : i))
            : [...list, image];
          update(id, (item) => ({ ...item, messages: messages(item) }));
          return;
        }
        if (action === "inputClosed") {
          const result: { id: string; answers: string[][] | null } =
            JSON.parse(chunk);
          label = tr("Готовлю ответ");
          update(id, (item) => {
            if (item.waiting !== result.id) return item;
            const answers = result.answers;
            return {
              ...item,
              waiting: undefined,
              activity: item.activity && { ...item.activity, label },
              messages: item.messages.map((m): Message =>
                m.id !== result.id
                  ? m
                  : {
                      ...m,
                      questionState: answers ? "sent" : "closed",
                      text: m
                        .questions!.map((q, i) =>
                          [q.title, ...(answers?.[i] ?? [])].join("\n"),
                        )
                        .join("\n\n"),
                    },
              ),
            };
          });
          return;
        }
        if (action === "question" || action === "input") {
          const prompt: Message = JSON.parse(chunk);
          if (!prompt.questions?.length || !prompt.id) return;
          prompt.requiresAnswer = action === "input";
          if (prompt.requiresAnswer)
            prompt.text = prompt.questions.map((q) => q.title).join("\n\n");
          update(id, (item) => {
            if (item.messages.some((m) => m.id === prompt.id)) return item;
            // Новый вопрос в этом ходе подтверждает доставку предыдущего ответа.
            const list = item.messages.map((m): Message =>
              choice && m.id === choice.id
                ? { ...m, questionState: "sent" }
                : m,
            );
            const index = list.findIndex((m) => m.id === answer.id);
            if (index < 0) return item;
            // Закрепляем вступление. Следующий фрагмент придёт после вопроса.
            const segment =
              shown || actions.length
                ? [
                    {
                      ...answer,
                      id: answer.id + "-part-" + index,
                      text: shown,
                      actions,
                      generated: undefined,
                    },
                  ]
                : [];
            list.splice(index, 1, ...segment, prompt, { ...answer });
            shown = "";
            prefix = "";
            actions = [];
            return {
              ...item,
              messages: list,
              waiting: prompt.requiresAnswer ? prompt.id : item.waiting,
            };
          });
          return;
        }
        if (approval) {
          update(id, (t) => ({
            ...t,
            approval: chunk ? JSON.parse(chunk) : undefined,
          }));
          return;
        }
        if (action === "document") {
          answer.documents = [...(answer.documents ?? []), JSON.parse(chunk)];
          return;
        }
        if (action === "project") {
          projectSelected(id, JSON.parse(chunk));
          return;
        }
        if (action === "diff") answer.diff = chunk;
        else if (action === "activity") label = chunk;
        else if (action) actions = [...actions, chunk];
        else {
          label = tr("Пишу ответ");
          // replace может повторить весь текст хода до дополнения.
          if (replace && prefix && !chunk.startsWith(prefix)) {
            // При прерывании движок может убрать незавершённый фрагмент.
            prefix = prefix.startsWith(chunk) ? chunk : "";
          }
          shown = replace ? chunk.slice(prefix.length) : shown + chunk;
          if (prefix && shown.startsWith("\n\n")) {
            prefix += "\n\n";
            shown = shown.slice(2);
          }
        }
        frame ??= setTimeout(() => {
          frame = undefined;
          update(id, (item) => ({
            ...item,
            activity: item.activity && { ...item.activity, label },
            messages: messages(item),
          }));
        }, 16);
      },
      controller.signal,
      (conversationId) => update(id, (item) => ({ ...item, conversationId })),
    );
  } catch {
    result = {
      kind: "failed",
      error: {
        code: "unavailable",
        message: tr("Не удалось получить ответ. Попробуйте ещё раз."),
      },
    };
  }
  if (answer.generated) {
    answer.generated = answer.generated.filter((i) => i.status !== "running");
    if (!answer.generated.length && !shown && result.kind === "completed")
      shown = tr("Движок завершил запрос без изображения.");
  } else if (generateImage && !shown && result.kind === "completed")
    shown = tr(
      "Модель не вернула изображение. Проверьте доступ к генерации для выбранной модели.",
    );
  answer.duration = Math.max(1, Math.ceil((Date.now() - since) / 1000));
  clearTimeout(frame);
  requests.delete(id);
  const url = launch ? localPreview(prefix + shown) : undefined;
  const error =
    result.kind === "failed" && result.error
      ? { ...result.error, message: tr(result.error.message) }
      : undefined;
  const status = controller.signal.aborted ? "cancelled" : result.kind;
  if (status === "cancelled") shown += " " + tr("[Вывод остановлен]");
  else if (error?.code === "limit") answer.limitError = error.message;
  else if (error) shown += (shown ? "\n\n" : "") + error.message;
  update(id, (item) => ({
    ...item,
    pendingMedia: result.pendingMedia,
    preview: launch
      ? status === "completed" && url
        ? { url }
        : {
            error:
              status === "cancelled"
                ? tr("Запуск отменён")
                : error?.message ||
                  tr("Codex не вернул локальный адрес. Проверьте ответ."),
          }
      : item.preview,
    files:
      !keepDraft &&
      status === "failed" &&
      !item.draft &&
      !item.images?.length &&
      !item.files?.length
        ? t.files
        : item.files,
    images:
      !keepDraft &&
      status === "failed" &&
      !item.draft &&
      !item.images?.length &&
      !item.files?.length
        ? t.images
        : item.images,
    draft:
      !keepDraft && status === "failed" && !item.draft ? t.draft : item.draft,
    detected: item.detected?.pending ? undefined : item.detected,
    waiting: undefined,
    approval: undefined,
    activity: undefined,
    unread: useChat.getState().active !== id && status !== "cancelled",
    task: { ...task, status, error: status === "failed" ? error : undefined },
    messages: messages(item, status),
  }));
}

// Резервируем разные номера до запуска параллельных подключений.
export function reserveProfiles(ids: string[]) {
  useChat.setState(({ threads }) => {
    let id = Math.max(...threads.map((t) => t.id));
    return {
      threads: [
        ...threads,
        ...ids
          .filter((owner) => !threads.some((t) => t.profileId === owner))
          .map((profileId) => ({ ...empty(++id), profileId })),
      ],
    };
  });
}
