import { create } from "zustand";

type Thread = { id: number; draft: string; messages: string[]; busy: boolean };
const empty = (id: number): Thread => ({
  id,
  draft: "",
  messages: [],
  busy: false,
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
  if (!t || !text || t.busy) return;
  const controller = new AbortController();
  requests.set(id, controller);
  const start = [...t.messages, text];
  update(id, (item) => ({
    ...item,
    draft: "",
    busy: true,
    messages: [...start, ""],
  }));
  let shown = "";
  try {
    const result = Array.from(await reply(text));
    const step = Math.max(4, Math.ceil(result.length / 80));
    for (
      let i = 0;
      i < result.length && !controller.signal.aborted;
      i += step
    ) {
      shown += result.slice(i, i + step).join("");
      update(id, (item) => ({ ...item, messages: [...start, shown] }));
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } catch {
    shown = "Не удалось получить ответ от приложения. Проверьте запуск Wails.";
  } finally {
    if (controller.signal.aborted) shown += " [Вывод остановлен]";
    update(id, (item) => ({
      ...item,
      busy: false,
      messages: [...start, shown],
    }));
    requests.delete(id);
  }
}
