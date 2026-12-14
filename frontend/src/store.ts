import { create } from "zustand";

import type { Conversation, Message, Task } from "./shared/contracts";

type Thread = Conversation & { draft: string; task?: Task };
let nextTask = 0;
const empty = (id: number): Thread => ({
  id,
  draft: "",
  messages: [],
  profileId: "demo",
});

type State = {
  threads: Thread[];
  active: number;
  select: (id: number) => void;
  createThread: () => void;
  update: (id: number, mutate: (thread: Thread) => Thread) => void;
};

export const useChat = create<State>((set) => ({
  threads: [empty(1)],
  active: 1,
  select: (active) => set({ active }),
  createThread: () =>
    set(({ threads }) => {
      const active = threads[0].id + 1;
      return { threads: [empty(active), ...threads], active };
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

export async function send(
  id: number,
  reply: (text: string) => Promise<string>,
) {
  const { threads, update } = useChat.getState();
  const t = threads.find((item) => item.id === id);
  const text = t?.draft.trim();
  if (!t || !text || t.task?.status === "running") return;
  const controller = new AbortController();
  requests.set(id, controller);
  const task: Task = {
    id: String(++nextTask),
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
  let error: Task["error"];
  try {
    const result = Array.from(await reply(text));
    const step = Math.max(4, Math.ceil(result.length / 80));
    for (
      let i = 0;
      i < result.length && !controller.signal.aborted;
      i += step
    ) {
      shown += result.slice(i, i + step).join("");
      update(id, (item) => ({
        ...item,
        messages: [...start, { ...answer, text: shown }],
      }));
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } catch {
    shown = "Не удалось получить ответ от приложения. Проверьте запуск Wails.";
    error = { code: "unavailable", message: shown };
  } finally {
    if (controller.signal.aborted) shown += " [Вывод остановлен]";
    update(id, (item) => ({
      ...item,
      task: {
        ...task,
        error,
        status: controller.signal.aborted
          ? "cancelled"
          : error
            ? "failed"
            : "completed",
      },
      messages: [...start, { ...answer, text: shown }],
    }));
    requests.delete(id);
  }
}
