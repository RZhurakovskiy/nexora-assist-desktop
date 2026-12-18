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
}: {
  profiles: Profile[];
  now: number;
  wanted: string;
  owner: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const all = useChat((s) => s.threads);
  const sessions = useSessions();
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
      {profiles.map(({ id, name }, i) => {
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
              title={session?.error ? name + " · " + session.error : name}
              data-wanted={wanted === id}
              aria-pressed={owner === id}
              onClick={() => onChange(id)}
            >
              <span className="profile-heading">
                <span aria-hidden className="profile-avatar">
                  {name === tr("Профиль") + " " + (i + 1)
                    ? i + 1
                    : name
                        .trim()
                        .split(/[^\p{L}\p{N}]+/u)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((s) => Array.from(s)[0])
                        .join("")
                        .toUpperCase() || i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{name}</span>
                  {status && (
                    <span className="profile-status block">{status}</span>
                  )}
                </span>
              </span>
              {phase === "ready" && (
                <Meters
                  quota={session.quota}
                  now={now}
                  loading={!!session.limitsRequest}
                />
              )}
            </button>
            {canRefresh && (
              <RefreshLimits owner={id} loading={!!session.limitsRequest} />
            )}
          </div>
        );
      })}
    </div>
  );
}
