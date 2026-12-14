import { expect, test, vi } from "vitest";
import { useChat } from "./store";

test("черновики чата, проекта и Dots существуют только до перезапуска", async () => {
  const state = useChat.getState();
  const current = () =>
    useChat.getState().threads.find((t) => t.id === useChat.getState().active)!;
  const modes = [
    "chat",
    "project",
    "dot:00000000-0000-0000-0000-000000000000",
    "dot:33333333-3333-4333-8333-333333333333",
  ] as const;
  for (const mode of modes) {
    state.switchMode(mode);
    expect(current().draft).toBe("");
    state.update(1, (t) => ({ ...t, draft: "текст " + mode }));
  }
  state.createThread();
  expect(current().draft).toBe("");
  state.select(1);
  for (const mode of modes) {
    state.switchMode(mode);
    expect(current().draft).toBe("текст " + mode);
  }
  vi.resetModules();
  const fresh = (await import("./store")).useChat.getState();
  expect(fresh.threads[0].draft).toBe("");
  expect(fresh.threads[0].parked.size).toBe(0);
});
