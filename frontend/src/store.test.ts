import { expect, test } from "vitest";
import { send, stop, useChat } from "./store";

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
