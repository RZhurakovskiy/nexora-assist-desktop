import { afterEach, expect, test, vi } from "vitest";
import { stream } from "./stream";
import { send, stop, useChat } from "./store";

type Event = Parameters<
  Parameters<NonNullable<Window["runtime"]>["EventsOn"]>[1]
>[0];
function bridge() {
  const listeners = new Set<(e: Event) => void>();
  const service = {
    Start: vi.fn(async (_req: Parameters<typeof stream>[0]) => {}),
    Cancel: vi.fn(async (_thread: number, _task: string) => {}),
  };
  vi.stubGlobal("window", {
    go: { chat: { Service: service } },
    runtime: {
      EventsOn: (name: string, fn: (e: Event) => void) => {
        expect(name).toBe("chat:stream");
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
  });
  return {
    service,
    listeners,
    emit: (e: Event) => listeners.forEach((f) => f(e)),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useChat.setState(useChat.getInitialState(), true);
});

test("два потока разделены, дубли и устаревшие фрагменты пропускаются", async () => {
  const { service, listeners, emit } = bridge();
  const store = useChat.getState();
  store.createThread();
  for (const id of [1, 2]) store.update(id, (t) => ({ ...t, draft: "тест" }));
  const first = send(1, stream),
    second = send(2, stream);
  const [a, b] = service.Start.mock.calls.map(([r]) => r);
  emit({ ...a, seq: 1, kind: "delta", text: "A" });
  emit({ ...a, seq: 1, kind: "delta", text: "A" });
  emit({ ...b, taskId: a.taskId, seq: 1, kind: "delta", text: "старое" });
  emit({ ...b, seq: 1, kind: "delta", text: "Б" });
  stop(1);
  await Promise.resolve();
  expect(service.Cancel).toHaveBeenCalledWith(1, a.taskId);
  emit({ ...a, seq: 2, kind: "delta", text: "лишнее" });
  emit({ ...a, seq: 3, kind: "cancelled" });
  emit({ ...b, seq: 2, kind: "completed" });
  await Promise.all([first, second]);
  const [other, original] = useChat.getState().threads;
  expect(original.messages[1].text).toBe("A [Вывод остановлен]");
  expect(other.messages[1].text).toBe("Б");
  expect(other.task?.status).toBe("completed");
  expect(listeners.size).toBe(0);
});

test("пропуск номера завершает задачу, частичный текст сохраняется", async () => {
  const { service, listeners, emit } = bridge();
  useChat.getState().update(1, (t) => ({ ...t, draft: "тест" }));
  const pending = send(1, stream);
  const [req] = service.Start.mock.calls[0];
  emit({ ...req, seq: 1, kind: "delta", text: "Начало" });
  emit({ ...req, seq: 3, kind: "completed" });
  await pending;
  const thread = useChat.getState().threads[0];
  expect(thread.task?.error?.code).toBe("disconnected");
  expect(thread.messages[1].text).toMatch(/^Начало.*Соединение/s);
  expect(listeners.size).toBe(0);
});

test("таймаут освобождает подписку и отменяет задачу", async () => {
  vi.useFakeTimers();
  const { service, listeners } = bridge();
  const pending = stream(
    { threadId: 1, taskId: "a", text: "тест" },
    vi.fn(),
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(10000);
  expect(await pending).toMatchObject({
    kind: "failed",
    error: { code: "disconnected" },
  });
  expect(service.Cancel).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);
});

test("ошибка запуска не оставляет активный запрос", async () => {
  const { service, listeners } = bridge();
  service.Start.mockRejectedValueOnce(new Error("отказ"));
  useChat.getState().update(1, (t) => ({ ...t, draft: "тест" }));
  await send(1, stream);
  expect(useChat.getState().threads[0].task?.status).toBe("failed");
  expect(listeners.size).toBe(0);
});
