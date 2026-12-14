import { localPreview } from "./browser/address";
import type { Source, Connection } from "./stream";
import { create } from "zustand";

import type { Conversation, Message, Task } from "./shared/contracts";

type Mode = "chat" | "project" | `dot:${string}`;
export type Thread = Conversation & {
  folder?: string;
  skills?: string[];
  skill?: string;
  approval?: { label: string; reason: string; token: string };
  study?: string;
  preview?: { url?: string; error?: string; launching?: boolean };
  archived?: boolean;
  unread?: boolean;
  model?: string;
  models?: Connection["models"];
  effort?: string;
  images?: string[];
  cursor?: string;
  draft: string;
  mode: Mode;
  parked: Map<Mode, string>;
  task?: Task;
};
let nextTask = 0;
const empty = (id: number): Thread => ({
  id,
  draft: "",
  mode: "chat",
  parked: new Map(),
  messages: [],
  profileId: "demo",
});

type State = {
  threads: Thread[];
  last: Record<string, number>;
  switchProfile: (profile: string) => void;
  active: number;
  select: (id: number) => void;
  switchMode: (mode: Mode) => void;
  createThread: () => void;
  connected: (id: number, session: Connection) => void;
  logout: () => void;
  remove: (ids: number[], archive?: boolean) => void;
  update: (id: number, mutate: (thread: Thread) => Thread) => void;
};

export const useChat = create<State>((set, get) => ({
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
    const candidates = threads.filter(
      (t) => t.profileId === profile && !t.archived,
    );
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
  connected: (id, session) =>
    set(({ threads }) => {
      const previous = threads.find((t) => t.id === id);
      const next: Thread = {
        ...empty(id),
        mode: session.project ? "project" : "chat",
        study: session.study,
        effort: session.effort,
        profileId: session.profileId,
        model: session.model,
        models: session.models,
        images: previous?.images,
        cursor: session.nextCursor,
        messages: session.messages,
        draft: previous?.draft ?? "",
      };
      return {
        active: id,
        threads: [next, ...threads.filter((t) => t.id !== id)],
      };
    }),
  remove: (ids, archive) =>
    set(({ threads, active }) => {
      const next = threads.flatMap((t) => {
        if (!ids.includes(t.id)) return [t];
        if (t.model)
          return [{ ...t, messages: [], cursor: undefined, task: undefined }];
        return archive ? [{ ...t, archived: true }] : [];
      });
      const owner = threads.find((t) => t.id === active)!.profileId;
      if (!next.some((t) => t.profileId === owner && !t.model && !t.archived))
        next.push({
          ...empty(Math.max(...threads.map((t) => t.id)) + 1),
          profileId: owner,
        });
      return {
        threads: next,
        active: next.some((t) => t.id === active && !t.archived)
          ? active
          : next.find((t) => t.profileId === owner && !t.archived)!.id,
      };
    }),
  logout: () =>
    set(({ threads, active }) => {
      const owner = threads.find((t) => t.id === active)!.profileId;
      const remaining = threads.filter(
        (t) => !t.model || t.profileId !== owner,
      );
      const demo = remaining.find((t) => t.profileId === owner && !t.archived);
      if (demo) return { threads: remaining, active: demo.id };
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
  createThread: () =>
    set(({ threads, active: previous }) => {
      const active = Math.max(...threads.map((t) => t.id)) + 1;
      const parent = threads.find((t) => t.id === previous)!;
      return {
        threads: [
          {
            ...empty(active),
            profileId: parent.profileId,
            mode: parent.mode,
            folder: parent.folder,
            skills: parent.skills,
            study: parent.study,
            model: parent.model,
            models: parent.models,
            effort: parent.effort,
          },
          ...threads,
        ],
        active,
      };
    }),
  update: (id, mutate) =>
    set(({ threads }) => ({
      threads: threads.map((t) => (t.id === id ? mutate(t) : t)),
    })),
}));

const requests = new Map<number, AbortController>();

export function stop(id: number) {
  requests.get(id)?.abort();
}

export async function send(id: number, source: Source, launch = false) {
  const { threads, update } = useChat.getState();
  const t = threads.find((item) => item.id === id);
  if (launch && (!t?.model || t.mode !== "project")) return;
  const text = launch
    ? "Запусти локальный сайт текущего проекта. Проверь доступность и верни точный URL с localhost или 127.0.0.1 и портом. Системный браузер не открывай. Если запуск не удался, сообщи причину."
    : t?.draft.trim();
  const images = launch ? undefined : t?.images;
  if (!t || !text || t.task?.status === "running") return;
  const controller = new AbortController();
  requests.set(id, controller);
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
    attachments: [],
  };
  const answer: Message = {
    id: task.id + "-reply",
    role: "assistant",
    text: "",
    attachments: [],
  };
  const start = [...t.messages, user];
  update(id, (item) => ({
    ...item,
    draft: launch ? item.draft : "",
    images: launch ? item.images : undefined,
    preview: launch ? { launching: true } : item.preview,
    task,
    messages: [...start, answer],
  }));
  let shown = "";
  let actions: string[] = [];
  let frame: ReturnType<typeof setTimeout> | undefined;
  const messages = () => [...start, { ...answer, text: shown, actions }];
  let result: Awaited<ReturnType<Source>>;
  try {
    result = await source(
      {
        threadId: id,
        taskId: task.id,
        text,
        skill: launch ? undefined : t.skill,
        project: t.mode === "project",
        model: t.model,
        effort: t.effort,
        images,
        profileId: t.model ? t.profileId : undefined,
      },
      (chunk, replace, action, approval) => {
        if (approval) {
          update(id, (t) => ({
            ...t,
            approval: chunk ? JSON.parse(chunk) : undefined,
          }));
          return;
        }
        if (action) actions = [...actions, chunk];
        else shown = replace ? chunk : shown + chunk;
        frame ??= setTimeout(() => {
          frame = undefined;
          update(id, (item) => ({ ...item, messages: messages() }));
        }, 16);
      },
      controller.signal,
    );
  } catch {
    result = {
      kind: "failed",
      error: {
        code: "unavailable",
        message:
          "Не удалось получить ответ от приложения. Проверьте запуск Wails.",
      },
    };
  }
  clearTimeout(frame);
  requests.delete(id);
  const url = launch ? localPreview(shown) : undefined;
  const error = result.kind === "failed" ? result.error : undefined;
  const status = controller.signal.aborted ? "cancelled" : result.kind;
  if (status === "cancelled") shown += " [Вывод остановлен]";
  else if (error) shown += (shown ? "\n\n" : "") + error.message;
  update(id, (item) => ({
    ...item,
    preview: launch
      ? status === "completed" && url
        ? { url }
        : {
            error:
              status === "cancelled"
                ? "Запуск отменён"
                : error?.message ||
                  "Codex не вернул локальный адрес. Проверьте ответ.",
          }
      : item.preview,
    images:
      !launch && status === "failed" && !item.draft && !item.images?.length
        ? t.images
        : item.images,
    draft: !launch && status === "failed" && !item.draft ? t.draft : item.draft,
    approval: undefined,
    unread: useChat.getState().active !== id && status !== "cancelled",
    task: { ...task, status, error: status === "failed" ? error : undefined },
    messages: messages(),
  }));
}
