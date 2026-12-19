import { tr } from "./i18n";
import { isClaude, loadClaude, claudeAPI, useClaude } from "./claude";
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
type Session = {
  profileName?: string;
  phase: Phase;
  quota?: Quota;
  limitsRequest?: symbol;
  error?: string;
};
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
  useChat.getState().setAccess(id, session.fullAccess === true);
  useSessions.setState({
    [id]: {
      phase: "ready",
      profileName: session.profileName,
      quota: mergeLimits(sessions()[id]?.quota, session.limits),
    },
  });
  if (!session.limits && !isClaude(id)) void refresh(id);
}
export function signedOut(id: string) {
  useChat.getState().setAccess(id, false);
  useSessions.setState({ [id]: { phase: "login" } });
}
export async function refresh(id: string) {
  if (isClaude(id)) return;
  const accounts = window.go?.codex?.Accounts;
  const before = sessions()[id];
  if (before?.phase !== "ready" || before.limitsRequest || !accounts?.Limits)
    return;
  const request = Symbol();
  useSessions.setState({ [id]: { ...before, limitsRequest: request } });
  const data = await accounts.Limits(id).catch(() => undefined);
  const current = sessions()[id];
  if (current?.limitsRequest !== request) return;
  const quota = mergeLimits(before.quota, data);
  // Пока шёл запрос, движок мог обновить только одно окно лимитов.
  for (const key of ["primary", "secondary"] as const) {
    if (current.quota?.[key] !== before.quota?.[key])
      quota[key] = current.quota?.[key];
  }
  useSessions.setState({
    [id]: { ...current, quota, limitsRequest: undefined },
  });
}
export function watchLimits() {
  return window.runtime?.EventsOn("chat:stream", (event) => {
    const id = event.profileId;
    if (!id) return;
    if (event.kind === "limits") receive(id, event.limits, true);
    if (["completed", "cancelled", "failed"].includes(event.kind)) {
      if (isClaude(id)) void loadClaude();
      else void refresh(id);
    }
  });
}
export async function connectProfile(id: string, login = false) {
  const current = sessions()[id];
  if (current && ["connecting", "authorizing", "ready"].includes(current.phase))
    return;
  const provider = useClaude.getState().profiles.find((p) => p.id === id);
  if (provider?.offline) {
    signedOut(id);
    return;
  }
  if (provider && !provider.models?.length && claudeAPI()?.RefreshCatalog) {
    void claudeAPI()!
      .RefreshCatalog(id)
      .then(loadClaude)
      .catch(() => {
        /* Manual IDs also work without a catalog. */
      });
  }
  const api = forProfile(id);
  const t = useChat.getState().threads.find((t) => t.profileId === id);
  if (!api || !t) return;
  useSessions.setState({
    [id]: { phase: login ? "authorizing" : "connecting" },
  });
  try {
    const result = await api.Connect(t.id, login);
    if (result.profileId !== id || !result.model)
      throw new Error(tr("Профиль не совпадает с выбранным."));
    useChat.getState().connected(t.id, result, true);
    ready(result);
  } catch (error) {
    const reason = codexError(error);
    const required = login || reason === tr("Необходимо войти в профиль.");
    useSessions.setState({
      [id]: {
        phase: required ? "login" : "error",
        error: required && !login ? undefined : reason,
      },
    });
  }
}
export async function restoreProfiles(ids: string[]) {
  reserveProfiles(ids);
  const queue = ids.filter((id) => !sessions()[id]);
  for (const id of queue) useSessions.setState({ [id]: { phase: "queued" } });
  const active = queue.shift();
  if (active) await connectProfile(active);
  async function worker() {
    // Выбор карточки запускает connectProfile сразу, вне фоновой очереди.
    for (let id = queue.shift(); id; id = queue.shift()) {
      if (sessions()[id]?.phase === "queued") await connectProfile(id);
    }
  }
  await Promise.all([worker(), worker()]);
}
