import { useClaude } from "./claude";
import { Provider, Balance, SyncBalance } from "./ClaudePanel";
import { tr } from "./i18n";
import { useSessions } from "./sessions";
import { Meters, RefreshLimits } from "./Quota";

import { useLayoutEffect, useRef } from "react";
import { useChat } from "./store";
import type { Profile } from "./stream";

export function Profiles({
  profiles,
  now,
  wanted,
  owner,
  disabled,
  onChange,
  onUsage,
}: {
  profiles: Profile[];
  now: number;
  wanted: string;
  owner: string;
  disabled: boolean;
  onChange: (id: string) => void;
  onUsage?: () => void;
}) {
  const all = useChat((s) => s.threads);
  const sessions = useSessions();
  const claudes = useClaude((s) => s.profiles);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [owner]);
  return (
    <div
      ref={list}
      role="group"
      aria-label={tr("Профили")}
      className="profile-cards"
    >
      {profiles.map(({ id, name }) => {
        const profile = claudes.find((p) => p.id === id);
        const items = all.filter((t) => t.profileId === id);
        const session = sessions[id];
        const phase = session?.phase;
        const status = [
          phase === "connecting" || phase === "queued"
            ? id === wanted
              ? tr("Открываем…")
              : tr("Подключение…")
            : phase === "authorizing"
              ? tr("Вход…")
              : phase === "login"
                ? tr("Войти")
                : phase === "error"
                  ? tr("Повторить подключение")
                  : "",
          items.some((t) => t.approval)
            ? tr("Запрос доступа")
            : items.some((t) => t.waiting)
              ? tr("Ждёт ответа")
              : items.some((t) => t.task?.status === "running")
                ? tr("Отвечает")
                : "",
          items.some((t) => t.unread) ? tr("Новый ответ") : "",
        ]
          .filter(Boolean)
          .join(" · ");

        const canRefresh =
          owner === id &&
          phase === "ready" &&
          !!window.go?.codex?.Accounts?.Limits;
        return (
          <div className="profile-card" key={id}>
            <button
              className="profile-select"
              type="button"
              disabled={disabled}
              title={[name, status, session?.error].filter(Boolean).join(" · ")}
              data-wanted={wanted === id}
              aria-pressed={owner === id}
              onClick={() => onChange(id)}
            >
              <span className="profile-heading">
                <span className="min-w-0 flex-1 flex items-center gap-1">
                  <span className="block truncate">{name}</span>
                  {status && (
                    <span className="profile-status truncate" title={status}>
                      {status}
                    </span>
                  )}
                </span>
                <Provider id={id} />
              </span>
              {profile ? (
                <Balance usage={profile.usage} />
              ) : (
                phase === "ready" && (
                  <Meters
                    quota={session.quota}
                    now={now}
                    loading={!!session.limitsRequest}
                  />
                )
              )}
            </button>
            {profile && owner === id ? (
              <>
                {!profile.offline && <SyncBalance profile={profile} />}
                {onUsage && profile.usage.remaining == null && (
                  <button
                    type="button"
                    className="set-package"
                    onClick={onUsage}
                  >
                    {tr("Указать пакет")}
                  </button>
                )}
              </>
            ) : (
              canRefresh && (
                <RefreshLimits owner={id} loading={!!session.limitsRequest} />
              )
            )}
          </div>
        );
      })}
    </div>
  );
}
