import { expect, test } from "vitest";
import { addFollowUp, projectSelected, send, stop, useChat } from "./store";

test("распознавание корня в папке профиля сохраняет навык и адрес сайта", () => {
  const state = useChat.getState();
  const id = state.active;
  const preview = { url: "http://localhost:3000" };
  const project = { folder: "profile", defaultFolder: true };
  state.update(id, (t) => ({
    ...t,
    ...project,
    mode: "project",
    skill: "test",
    preview,
  }));
  const selected = { ...project, task: "site", pending: false };
  projectSelected(id, { ...selected, options: ["profile"], inProfile: true });
  expect(useChat.getState().threads[0].detected?.inProfile).toBe(true);
  projectSelected(id, { ...selected, options: null });
  expect(useChat.getState().threads[0]).toMatchObject({
    ...project,
    detected: undefined,
    skill: "test",
    preview,
  });
  useChat.setState(state);
});

test("прерванное подключение не оставляет временную папку активной", async () => {
  const state = useChat.getState();
  state.createThread();
  const id = useChat.getState().active;
  const current = () => useChat.getState().threads.find((t) => t.id === id)!;
  state.update(id, (t) => ({
    ...t,
    mode: "project",
    folder: "profile",
    defaultFolder: true,
    skill: "test",
    draft: "сайт",
  }));
  let pending;
  await send(id, async (req, append) => {
    append(
      JSON.stringify({
        task: req.taskId,
        folder: "site",
        defaultFolder: false,
        options: ["site"],
        pending: true,
      }),
      false,
      "project",
    );
    pending = current();
    return { kind: "cancelled" };
  });
  expect(pending).toMatchObject({
    folder: "profile",
    detected: { pending: true, folder: "site" },
  });
  expect(current()).toMatchObject({
    folder: "profile",
    defaultFolder: true,
    skill: "test",
  });
  expect(current().detected).toBeUndefined();
  useChat.setState(state);
});

test("ответ и остановка относятся только к исходному чату", async () => {
  const state = useChat.getState();
  state.update(1, (t) => ({ ...t, draft: "Привет" }));
  const pending = send(1, async () => ({ kind: "completed" }));
  state.createThread();
  state.update(2, (t) => ({ ...t, draft: "Другой черновик" }));
  stop(1);
  await pending;
  const [next, old] = useChat.getState().threads;
  expect(next.draft).toBe("Другой черновик");
  expect(next.messages).toEqual([]);
  expect(old.messages[1].text).toContain("остановлен");
  expect(old.task?.status).toBe("cancelled");
  expect(old.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
});

test("пакет обновлений сохраняет ключ и последний фрагмент", async () => {
  const state = useChat.getState();
  state.createThread();
  const id = useChat.getState().active;
  state.update(id, (t) => ({ ...t, draft: "запрос" }));
  const last = () => useChat.getState().threads[0].messages.at(-1)!;
  await send(id, async (_, append) => {
    const original = last();
    for (let i = 0; i < 100; i++) append("а");
    expect(last()).toBe(original);
    await new Promise((r) => setTimeout(r, 32));
    expect(last().id).toBe(original.id);
    expect(last().text.length).toBe(100);
    append("итог", true);
    return { kind: "completed" };
  });
  expect(last().text).toBe("итог");
});

test("генерация меняет карточку на результат и снимает режим после отправки", async () => {
  const state = useChat.getState();
  state.createThread();
  const id = useChat.getState().active;
  const current = () => useChat.getState().threads.find((t) => t.id === id)!;
  state.update(id, (t) => ({ ...t, generateImage: true, draft: "Пейзаж" }));
  let requested = false;
  await send(id, async (req, append) => {
    requested = !!req.generateImage;
    const image = (id: string, status: string) =>
      append(JSON.stringify({ id, status }), false, "generation");
    image("one", "running");
    image("one", "ready");
    image("one", "ready");
    image("two", "running");
    return { kind: "cancelled" };
  });
  expect(requested).toBe(true);
  expect(current().generateImage).toBeFalsy();
  expect(current().messages.at(-1)?.generated).toEqual([
    { id: "one", status: "ready" },
  ]);
  expect(current().task?.status).toBe("cancelled");
});

test("дополнения разделяют ответ даже до отрисовки и при замене текста хода", async () => {
  const state = useChat.getState();
  state.createThread();
  const id = useChat.getState().active;
  const current = () => useChat.getState().threads.find((t) => t.id === id)!;
  state.update(id, (t) => ({ ...t, draft: "Запрос" }));
  await send(id, async ({ taskId }, append) => {
    append("Начало");
    addFollowUp(id, taskId, "Уточнение");
    append("\n\nПродолжаю");
    addFollowUp(id, taskId, "Деталь");
    append("Начало\n\nПродолжаю\n\nИтог", true);
    expect(current().task?.id).toBe(taskId);
    return { kind: "completed" };
  });
  expect(current().messages.map((m) => m.text)).toEqual([
    "Запрос",
    "Начало",
    "Уточнение",
    "Продолжаю",
    "Деталь",
    "Итог",
  ]);
});

test("дополнения сохраняются при обновлении ответа и не стирают новый черновик", async () => {
  const state = useChat.getState();
  state.createThread();
  const id = useChat.getState().active;
  const current = () => useChat.getState().threads.find((t) => t.id === id)!;
  const write = (draft: string) => state.update(id, (t) => ({ ...t, draft }));
  write("Запрос");
  await send(id, async (_, append) => {
    const task = current().task!.id;
    write("Уточнение");
    addFollowUp(id, task, "Уточнение");
    expect(current().draft).toBe("");
    write("Новый черновик");
    addFollowUp(id, task, "Ещё деталь");
    append("Ответ", true);
    return { kind: "completed" };
  });
  expect(current().draft).toBe("Новый черновик");
  expect(current().messages.map((m) => m.text)).toEqual([
    "Запрос",
    "Уточнение",
    "Ещё деталь",
    "Ответ",
  ]);
});
