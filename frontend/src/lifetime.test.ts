import { expect, test } from "vitest";
import { useChat } from "./store";

test("folder changes release old project messages and preserve other drafts", () => {
  const state = useChat.getState();
  state.update(1, (t) => ({ ...t, profileId: "p", draft: "chat" }));
  state.createThread();
  state.update(2, (t) => ({
    ...t,
    profileId: "q",
    mode: "project",
    draft: "other",
  }));
  state.createThread();
  state.update(3, (t) => ({ ...t, profileId: "p" }));
  for (let i = 0; i < 100; i++) {
    const id = useChat.getState().active;
    state.update(id, (t) => ({
      ...t,
      images: ["x".repeat(4096)],
      messages: [{ id: "old", role: "user", text: "old", attachments: [] }],
    }));
    state.createThread();
    state.createThread("replaceProject");
  }
  const threads = useChat.getState().threads;
  expect(threads.map((t) => t.draft)).toEqual(["", "other", "chat"]);
  expect(threads.every((t) => !t.images && !t.messages.length)).toBe(true);
});
