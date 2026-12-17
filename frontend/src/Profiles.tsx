import { useSessions, refresh } from "./sessions";
import { useWindowVisible } from "./visibility";
import { Meters, outdated } from "./Quota";
import { Check } from "lucide-react";
import { useLayoutEffect, useRef, useState, useEffect } from "react";
import { useChat } from "./store";
import type { Profile } from "./stream";

export function Profiles({
  profiles,
  wanted,
  owner,
  disabled,
  onChange,
}: {
  profiles: Profile[];
  wanted: string;
  owner: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const all = useChat((s) => s.threads);
  const sessions = useSessions();
  const visible = useWindowVisible();
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!visible) return;
    function update() {
      const time = Date.now();
      tick(time);
      for (const [id, s] of Object.entries(useSessions.getState())) {
        if (
          s.phase === "ready" &&
          s.quota &&
          Object.values(s.quota).some((w) => !w.stale && outdated(w, time))
        )
          void refresh(id);
      }
    }
    update();
    const timer = setInterval(update, 60000);
    return () => clearInterval(timer);
  }, [visible]);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [owner]);
  return (
    <div ref={list} role="group" aria-label="Профили" className="profile-cards">
      {profiles.map(({ id, name }, i) => {
        const items = all.filter((t) => t.profileId === id);
        const session = sessions[id];
        const phase = session?.phase;
        const status = [
          phase === "connecting" || phase === "queued"
            ? id === wanted
              ? "Открываем…"
              : "Подключение…"
            : phase === "authorizing"
              ? "Вход…"
              : phase === "login"
                ? "Войти"
                : phase === "error"
                  ? "Повторить подключение"
                  : "",
          items.some((t) => t.approval)
            ? "Запрос доступа"
            : items.some((t) => t.waiting)
              ? "Ждёт ответа"
              : items.some((t) => t.task?.status === "running")
                ? "Отвечает"
                : "",
          items.some((t) => t.unread) ? "Новый ответ" : "",
        ]
          .filter(Boolean)
          .join(" · ");

        return (
          <button
            key={id}
            type="button"
            disabled={disabled}
            title={session?.error ? name + " · " + session.error : name}
            data-wanted={wanted === id}
            aria-pressed={owner === id}
            onClick={() => onChange(id)}
          >
            <span className="profile-heading">
              <span aria-hidden className="profile-number">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{name}</span>
                {status && (
                  <span className="profile-status block">{status}</span>
                )}
              </span>
              {owner === id && <Check aria-hidden />}
            </span>
            {phase === "ready" && (
              <Meters
                quota={session.quota}
                now={now}
                loading={!!session.limitsRequest}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
