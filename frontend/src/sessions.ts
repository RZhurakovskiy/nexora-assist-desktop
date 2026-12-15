import { create } from "zustand";
import {
  forProfile,
  codexError,
  type Connection,
  type RateWindow,
  type Limits,
} from "./stream";
import { useChat, reserveProfiles } from "./store";

type Phase =
  "queued" | "connecting" | "login" | "authorizing" | "error" | "ready";
export type Snapshot = RateWindow & { received: number; stale?: boolean };
export type Quota = Partial<Record<"primary" | "secondary", Snapshot>>;
type Session = { phase: Phase; quota?: Quota; error?: string };
export const useSessions = create<Record<string, Session>>(() => ({}));
const sessions = () => useSessions.getState();

export function mergeLimits(
  old: Quota = {},
  data?: Limits,
  partial = false,
  now = Date.now(),
) {
  const result: Quota = {};
  for (const key of ["primary", "secondary"] as const) {
    const next = data?.[key],
      previous = old[key];
    if (
      next &&
      typeof next.usedPercent === "number" &&
      Number.isFinite(next.usedPercent) &&
      next.usedPercent >= 0 &&
      next.usedPercent <= 100
    ) {
      result[key] = {
        ...(partial ? previous : {}),
        ...next,
        stale: false,
        received: now,
      };
    } else if (previous && (partial || !data)) {
      result[key] = partial ? previous : { ...previous, stale: true };
    }
  }
  return result;
}
function receive(id: string, data?: Limits, partial = false) {
  const current = sessions()[id];
  if (current?.phase !== "ready") return;
  useSessions.setState({
    [id]: { ...current, quota: mergeLimits(current.quota, data, partial) },
  });
}
export function ready(session: Connection) {
  const id = session.profileId;
  useSessions.setState({
    [id]: {
      phase: "ready",
      quota: mergeLimits(sessions()[id]?.quota, session.limits),
    },
  });
}
export function signedOut(id: string) {
  useSessions.setState({ [id]: { phase: "login" } });
}
export async function refresh(id: string) {
  const accounts = window.go?.codex?.Accounts;
  const before = sessions()[id];
  if (before?.phase !== "ready" || !accounts?.Limits) return;
  const data = await accounts.Limits(id).catch(() => undefined);
  // Запоздалый ответ не заменяет более свежие события или другой сеанс.
  if (sessions()[id] === before) receive(id, data);
}
export function watchLimits() {
  return window.runtime?.EventsOn("chat:stream", (event) => {
    const id = event.profileId;
    if (!id) return;
    if (event.kind === "limits") receive(id, event.limits, true);
    if (["completed", "cancelled", "failed"].includes(event.kind))
      void refresh(id);
  });
}
export async function connectProfile(id: string, login = false) {
  const current = sessions()[id];
  if (current && ["connecting", "authorizing", "ready"].includes(current.phase))
    return;
  const api = forProfile(id);
  const t = useChat
    .getState()
    .threads.find((t) => t.profileId === id && !t.archived);
  if (!api || !t) return;
  useSessions.setState({
    [id]: { phase: login ? "authorizing" : "connecting" },
  });
  try {
    const result = await api.Connect(t.id, login);
    if (result.profileId !== id || !result.model)
      throw new Error("Профиль не совпадает с выбранным.");
    useChat.getState().connected(t.id, result, true);
    ready(result);
  } catch (error) {
    const reason = codexError(error);
    const required = login || reason === "Необходимо войти в профиль.";
    useSessions.setState({
      [id]: {
        phase: required ? "login" : "error",
        error: required && !login ? undefined : reason,
      },
    });
  }
}
export function restoreProfiles(ids: string[]) {
  reserveProfiles(ids);
  const queue = ids.filter((id) => !sessions()[id]);
  for (const id of queue) useSessions.setState({ [id]: { phase: "queued" } });
  async function worker() {
    for (let id = queue.shift(); id; id = queue.shift()) {
      if (sessions()[id]?.phase === "queued") await connectProfile(id);
    }
  }
  return Promise.all([worker(), worker()]);
}
