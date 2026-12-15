import { Check } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useChat } from "./store";
import type { Profile } from "./stream";

export function Profiles({
  profiles,
  owner,
  disabled,
  onChange,
}: {
  profiles: Profile[];
  owner: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const all = useChat((s) => s.threads);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current
      ?.querySelector("[aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [owner]);
  return (
    <div ref={list} role="group" aria-label="Профили" className="profile-cards">
      {profiles.map(({ id, name }, i) => {
        const items = all.filter((t) => t.profileId === id && !t.archived);
        const status = [
          items.some((t) => t.approval)
            ? "Запрос доступа"
            : items.some((t) => t.task?.status === "running")
              ? "Отвечает"
              : "",
          items.some((t) => t.unread) ? "Новый ответ" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        const [user, ...domain] = name.split("@");
        return (
          <button
            key={id}
            type="button"
            disabled={disabled}
            title={name}
            aria-pressed={owner === id}
            onClick={() => onChange(id)}
          >
            <span aria-hidden className="profile-number">
              {i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{user || "Профиль"}</span>
              {domain.length > 0 && (
                <span className="profile-domain block truncate">
                  @{domain.join("@")}
                </span>
              )}
              {status && <span className="profile-status block">{status}</span>}
            </span>
            {owner === id && <Check aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
