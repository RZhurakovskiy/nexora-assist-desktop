import type { Source } from "./stream";
import { create } from "zustand";

import type { Conversation, Message, Task } from "./shared/contracts";

type Mode = "chat" | "project" | `dot:${string}`;
type Thread = Conversation & {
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
  active: number;
  select: (id: number) => void;
  switchMode: (mode: Mode) => void;
  createThread: () => void;
  update: (id: number, mutate: (thread: Thread) => Thread) => void;
};

export const useChat = create<State>((set, get) => ({
  threads: [empty(1)],
  active: 1,
  select: (active) => set({ active }),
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
      const active = threads[0].id + 1;
      return {
        threads: [
          {
            ...empty(active),
            profileId: threads.find((t) => t.id === previous)!.profileId,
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

export async function send(id: number, source: Source) {
  const { threads, update } = useChat.getState();
  const t = threads.find((item) => item.id === id);
  const text = t?.draft.trim();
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
    draft: "",
    task,
    messages: [...start, answer],
  }));
  let shown = "";
  const messages = () => [...start, { ...answer, text: shown }];
  let result: Awaited<ReturnType<Source>>;
  try {
    result = await source(
      { threadId: id, taskId: task.id, text },
      (chunk) => {
        shown += chunk;
        update(id, (item) => ({ ...item, messages: messages() }));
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
  requests.delete(id);
  const error = result.kind === "failed" ? result.error : undefined;
  const status = controller.signal.aborted ? "cancelled" : result.kind;
  if (status === "cancelled") shown += " [Вывод остановлен]";
  else if (error) shown += (shown ? "\n\n" : "") + error.message;
  update(id, (item) => ({
    ...item,
    task: { ...task, status, error: status === "failed" ? error : undefined },
    messages: messages(),
  }));
}
