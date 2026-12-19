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
    Cancel: vi.fn(async (_task: string) => {}),
  };
  vi.stubGlobal("window", {
    go: { codex: { Bridge: service } },
    runtime: {
      EventsOn: (name: string, fn: (e: Event) => void) => {
        expect(name).toBe("chat:stream");
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
  });
  useChat
    .getState()
    .update(1, (t) => ({ ...t, model: "test", profileId: "p" }));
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

test("вопрос остаётся отдельной карточкой, ответ не забирает черновик с картинкой", async () => {
  const { service, emit } = bridge();
  const state = useChat.getState();
  const current = () => useChat.getState().threads[0];
  state.update(1, (t) => ({ ...t, draft: "сайт" }));
  const request = send(1, stream);
  const [r] = service.Start.mock.calls[0];
  const prompt = {
    role: "assistant",
    id: "q",
    text: "Какой сайт?",
    questions: [{ title: "Какой сайт?", options: ["Студия", "Визитка"] }],
    attachments: [],
  };
  emit({ ...r, kind: "delta", text: "Проверю.", seq: 1 });
  emit({ ...r, kind: "question", text: JSON.stringify(prompt), seq: 2 });
  emit({ ...r, kind: "question", text: JSON.stringify(prompt), seq: 3 });
  emit({ ...r, kind: "completed", seq: 4 });
  await request;
  expect(current().messages.map((m) => m.text)).toEqual([
    "сайт",
    "Проверю.",
    "Какой сайт?",
  ]);
  const images = ["data:image/png;base64,test"];
  state.update(1, (t) => ({ ...t, draft: "Отдельный вопрос", images }));
  const decision = send(1, stream, { answer: { id: "q", text: "Визитка" } });
  const [reply] = service.Start.mock.calls[1];
  expect(reply.text).toBe("Визитка");
  expect(reply.images).toBeUndefined();
  emit({ ...reply, kind: "completed", seq: 1 });
  await decision;
  expect(current()).toMatchObject({ draft: "Отдельный вопрос", images });
  expect(current().messages[2].questionState).toBe("sent");
  await send(1, stream, { answer: { id: "q", text: "Визитка" } });
  expect(service.Start).toHaveBeenCalledTimes(2);
});

test("обязательный вопрос приостанавливает таймаут до ответа", async () => {
  vi.useFakeTimers();
  const { service, emit, listeners } = bridge();
  const thread = () => useChat.getState().threads[0];
  useChat.getState().update(1, (t) => ({ ...t, draft: "сайт" }));
  const request = send(1, stream);
  const [r] = service.Start.mock.calls[0];
  const question = {
    id: "q",
    role: "assistant",
    questions: [{ title: "Цвет?" }],
  };
  emit({ ...r, seq: 1, kind: "input", text: JSON.stringify(question) });
  emit({ ...r, seq: 2, kind: "activity", text: "Работаю" });
  await vi.advanceTimersByTimeAsync(600000);
  expect(thread().waiting).toBe("q");
  expect(service.Cancel).not.toHaveBeenCalled();
  emit({
    ...r,
    seq: 3,
    kind: "inputClosed",
    text: JSON.stringify({ id: "q", answers: [["Синий"]] }),
  });
  expect(thread().waiting).toBeUndefined();
  expect(thread().messages[1]).toMatchObject({
    questionState: "sent",
    text: "Цвет?\nСиний",
  });
  await vi.advanceTimersByTimeAsync(180000);
  await request;
  expect(service.Cancel).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);
});

test("остановка закрывает обязательный вопрос без повторной отправки", async () => {
  const { service, emit, listeners } = bridge();
  useChat.getState().update(1, (t) => ({ ...t, draft: "сайт" }));
  const request = send(1, stream);
  const [r] = service.Start.mock.calls[0];
  emit({
    ...r,
    seq: 1,
    kind: "input",
    text: JSON.stringify({
      id: "q",
      role: "assistant",
      questions: [{ title: "Цвет?" }],
    }),
  });
  stop(1);
  emit({ ...r, seq: 2, kind: "cancelled" });
  await request;
  const thread = useChat.getState().threads[0];
  expect(thread.waiting).toBeUndefined();
  expect(thread.messages[1].questionState).toBe("closed");
  await send(1, stream, { answer: { id: "q", text: "Синий" } });
  expect(service.Start).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);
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
  expect(service.Cancel).toHaveBeenCalledWith(a.taskId);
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

test("статус команды виден только в своём чате и исчезает после ответа", async () => {
  vi.useFakeTimers();
  const { service, emit } = bridge();
  const state = useChat.getState();
  state.update(1, (t) => ({ ...t, draft: "тест" }));
  const pending = send(1, stream);
  const [request] = service.Start.mock.calls[0];
  const thread = () => useChat.getState().threads.find((t) => t.id === 1)!;
  expect(thread().activity?.label).toBe("Готовлю ответ");
  emit({
    ...request,
    seq: 1,
    kind: "activity",
    text: "Выполняю команду\ngo test",
  });
  state.createThread();
  await vi.advanceTimersByTimeAsync(20);
  expect(useChat.getState().threads[0].activity).toBeUndefined();
  expect(thread().activity?.label).toContain("go test");
  emit({ ...request, seq: 2, kind: "action", text: "Команда · go test\nok" });
  emit({ ...request, seq: 3, kind: "delta", text: "Готово" });
  await vi.advanceTimersByTimeAsync(20);
  expect(thread().activity?.label).toBe("Пишу ответ");
  emit({ ...request, seq: 4, kind: "completed" });
  await pending;
  expect(thread().activity).toBeUndefined();
  expect(thread().messages.at(-1)).toMatchObject({
    text: "Готово",
    actions: ["Команда · go test\nok"],
  });
});

test("после уточнения пустая замена удаляет только оборванную фразу", async () => {
  const { service, emit } = bridge();
  useChat.getState().update(1, (t) => ({ ...t, draft: "сайт" }));
  const pending = send(1, stream);
  const [{ threadId, taskId, profileId }] = service.Start.mock.calls[0];
  const event = { threadId, taskId, profileId };
  emit({ ...event, seq: 1, kind: "action", text: "Команда · dir" });
  emit({ ...event, seq: 2, kind: "delta", text: "Сделаю фотосту" });
  // При пустой строке Go опускает поле text.
  emit({ ...event, seq: 3, kind: "replace" });
  emit({ ...event, seq: 4, kind: "delta", text: "Сделаю визитку." });
  emit({ ...event, seq: 5, kind: "completed" });
  await pending;
  expect(useChat.getState().threads[0].messages.at(-1)).toMatchObject({
    text: "Сделаю визитку.",
    actions: ["Команда · dir"],
  });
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
    { threadId: 1, taskId: "a", profileId: "p", text: "тест" },
    vi.fn(),
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(180000);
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

test("после разрыва история заменяет частичный ответ только своего хода", async () => {
  const { emit } = bridge();
  const Start = vi.fn(async () => {});
  window.go!.codex = {
    Bridge: {
      Start,
      Cancel: vi.fn(),
      Connect: vi.fn(),
      Older: vi.fn(),
      Logout: vi.fn(),
    },
  };
  const input = { threadId: 1, taskId: "a", profileId: "p", text: "вопрос" };
  const event = { ...input, conversationId: "c", turnId: "t" };
  const append = vi.fn();
  const response = stream(input, append, new AbortController().signal);
  emit({ ...event, profileId: "other", seq: 1, kind: "delta", text: "лишнее" });
  emit({ ...event, seq: 1, kind: "delta", text: "начало" });
  emit({ ...event, turnId: "other", seq: 2, kind: "completed" });
  emit({ ...event, seq: 2, kind: "replace", text: "итог" });
  emit({ ...event, seq: 3, kind: "completed" });
  expect(await response).toMatchObject({ kind: "completed" });
  expect(append.mock.calls).toEqual([
    ["начало", false],
    ["итог", true],
  ]);
  expect(Start).toHaveBeenCalledOnce();
});

test("без профиля сообщение не отправляется и локальный ответ не создаётся", async () => {
  const { service } = bridge();
  const append = vi.fn();
  expect(
    await stream(
      { threadId: 1, taskId: "a", text: "вопрос" },
      append,
      new AbortController().signal,
    ),
  ).toMatchObject({ kind: "failed" });
  expect(append).not.toHaveBeenCalled();
  expect(service.Start).not.toHaveBeenCalled();
});
test("ошибка Codex сохраняет ввод без повторной отправки", async () => {
  const { service } = bridge();
  const state = useChat.getState();
  state.connected(2, {
    profileId: "p",
    conversationId: "",
    model: "model",
    messages: [],
    nextCursor: "",
  });
  state.update(2, (t) => ({ ...t, draft: "мой текст" }));
  window.go!.codex = {
    Bridge: {
      Start: vi.fn().mockRejectedValue("Необходимо войти в профиль."),
      Cancel: vi.fn(),
      Connect: vi.fn(),
      Older: vi.fn(),
      Logout: vi.fn(),
    },
  };
  await send(2, stream);
  const thread = useChat.getState().threads[0];
  expect(thread.draft).toBe("мой текст");
  expect(thread.task?.error?.message).toContain("войти");
  expect(service.Start).not.toHaveBeenCalled();
});

test("документы не переходят к другому профилю и остаются в черновике после ошибки", async () => {
  const { service } = bridge();
  const state = useChat.getState();
  const files = [
    {
      name: "notes.md",
      text: "hello",
      size: 5,
      id: "1",
      mimeType: "text/markdown",
    },
  ];
  state.update(1, (t) => ({ ...t, files }));
  state.switchProfile("other");
  expect(
    useChat.getState().threads.find((t) => t.profileId === "other")?.files,
  ).toBeUndefined();
  state.switchProfile("p");
  service.Start.mockRejectedValueOnce(new Error("offline"));
  await send(1, stream);
  expect(service.Start.mock.calls[0][0].attachments).toEqual(files);
  expect(useChat.getState().threads.find((t) => t.id === 1)?.files).toEqual(
    files,
  );
});
