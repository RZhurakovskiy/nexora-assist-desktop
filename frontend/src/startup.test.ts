import { afterEach, expect, it, vi } from "vitest";
import {
  connectProfile,
  ready,
  refresh,
  restoreProfiles,
  signedOut,
  useSessions,
  watchLimits,
} from "./sessions";
import { useChat } from "./store";
import type { Connection, Limits } from "./stream";

function session(profileId: string): Connection {
  return {
    profileId,
    model: "test",
    messages: [],
    conversationId: "",
    nextCursor: "",
  };
}

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

afterEach(() => {
  vi.unstubAllGlobals();
  useSessions.setState({}, true);
  useChat.setState(useChat.getInitialState(), true);
});

it("opens the selected profile before the initial limits arrive and preserves a newer event", async () => {
  const request = pending<Limits>();
  const read = vi.fn(() => request.promise);
  const on = vi.fn();
  vi.stubGlobal("window", {
    go: {
      codex: { Accounts: { Connect: async () => session("a"), Limits: read } },
    },
    runtime: { EventsOn: on },
  });
  watchLimits();
  await restoreProfiles(["a"]);
  expect(useSessions.getState().a.phase).toBe("ready");
  expect(useSessions.getState().a.limitsRequest).toBeDefined();
  const emit = on.mock.calls[0][1];
  emit({
    profileId: "a",
    kind: "limits",
    limits: { primary: { usedPercent: 50 } },
  });
  await refresh("a");
  expect(read).toHaveBeenCalledTimes(1);
  request.resolve({
    primary: { usedPercent: 30 },
    secondary: { usedPercent: 10 },
  });
  await vi.waitFor(() =>
    expect(useSessions.getState().a.limitsRequest).toBeUndefined(),
  );
  expect(useSessions.getState().a.quota).toMatchObject({
    primary: { usedPercent: 50 },
    secondary: { usedPercent: 10 },
  });
});

it("ignores an old reply after signing in again and tolerates a failed read", async () => {
  const old = pending<Limits>();
  const read = vi
    .fn()
    .mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("window", { go: { codex: { Accounts: { Limits: read } } } });
  ready(session("a"));
  signedOut("a");
  ready(session("a"));
  old.resolve({ primary: { usedPercent: 95 } });
  await vi.waitFor(() =>
    expect(useSessions.getState().a.limitsRequest).toBeUndefined(),
  );
  expect(useSessions.getState().a).toMatchObject({ phase: "ready", quota: {} });
  expect(useSessions.getState().a.quota?.primary).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
});

it("starts the chosen profile ahead of the queue exactly once while the owner is connecting", async () => {
  const owner = pending<Connection>();
  const connect = vi.fn((id: string) =>
    id === "a" ? owner.promise : Promise.resolve(session(id)),
  );
  vi.stubGlobal("window", {
    go: { codex: { Accounts: { Connect: connect } } },
  });
  const restored = restoreProfiles(["a", "b", "c", "d", "e"]);
  expect(useSessions.getState().b.phase).toBe("queued");
  await Promise.all([connectProfile("e"), connectProfile("e")]);
  expect(useSessions.getState().e.phase).toBe("ready");
  owner.resolve(session("a"));
  await restored;
  expect(connect.mock.calls.map(([id]) => id)).toEqual([
    "a",
    "e",
    "b",
    "c",
    "d",
  ]);
  expect(
    Object.values(useSessions.getState()).every((s) => s.phase === "ready"),
  ).toBe(true);
});

it("continues after cancellation and retries only the cancelled connection", async () => {
  const connect = vi
    .fn()
    .mockRejectedValueOnce("context canceled")
    .mockImplementation(async (id: string) => session(id));
  vi.stubGlobal("window", {
    go: { codex: { Accounts: { Connect: connect } } },
  });
  await restoreProfiles(["a", "b"]);
  expect(useSessions.getState().a.phase).toBe("error");
  expect(useSessions.getState().b.phase).toBe("ready");
  await connectProfile("a");
  expect(useSessions.getState().a.phase).toBe("ready");
  expect(connect.mock.calls.map(([id]) => id)).toEqual(["a", "b", "a"]);
});
