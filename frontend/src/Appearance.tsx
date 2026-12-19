import { tr } from "./i18n";
import { claudeAPI, isClaude } from "./claude";
import { useState } from "react";
export function profileName(p: { id: string; name: string }, index: number) {
  const custom = localStorage.getItem("profile.name." + p.id);
  if (custom) return custom;
  const name = p.name?.trim();
  if (!name || name === "Новый аккаунт")
    return tr("Профиль") + " " + (index + 1);
  return name.includes("@")
    ? name.split("@")[0] || tr("Профиль") + " " + (index + 1)
    : name;
}
export function ProfileName({
  id,
  name,
  rename,
}: {
  id: string;
  name: string;
  rename: (value: string) => void;
}) {
  const [value, set] = useState(name);
  const [saving, save] = useState(false);
  const [error, warn] = useState(false);
  return (
    <form
      className="personal"
      onSubmit={async (e) => {
        e.preventDefault();
        const label = value.trim();
        if (!label || saving) return;
        save(true);
        warn(false);
        try {
          if (isClaude(id)) await claudeAPI()!.RenameProfile(id, label);
          else await window.go!.codex!.Accounts!.RenameProfile(id, label);
          localStorage.removeItem("profile.name." + id);
          rename(label);
        } catch {
          warn(true);
        } finally {
          save(false);
        }
      }}
    >
      <label>
        {tr("Имя профиля")}
        <input
          maxLength={48}
          disabled={saving}
          required
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button disabled={saving || !value.trim() || name === value.trim()}>
        {saving ? tr("Сохраняем…") : tr("Сохранить")}
      </button>
      {error && (
        <span role="alert">{tr("Не удалось сохранить имя профиля.")}</span>
      )}
    </form>
  );
}
export function About() {
  return (
    <details className="extra">
      <summary>{tr("О приложении")}</summary>
      <strong>Nexora Assistant Desktop · 0.1.0</strong>
      <p>
        {tr(
          "Беседы с ChatGPT, работа над проектами с Nexora Code и просмотр сайтов во встроенном браузере.",
        )}
      </p>
      <a
        className="developer"
        href="https://github.com/RZhurakovskiy"
        target="_blank"
        rel="noreferrer"
        onClick={(e) => {
          if (window.runtime?.BrowserOpenURL) {
            e.preventDefault();
            window.runtime.BrowserOpenURL(e.currentTarget.href);
          }
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="currentColor"
          aria-hidden
        >
          <path d="M12 .5a12 12 0 0 0-3.8 23.4c.6.1.82-.26.82-.58v-2.2c-3.34.72-4.04-1.42-4.04-1.42-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.74.08-.74 1.21.09 1.85 1.24 1.85 1.24 1.07 1.84 2.81 1.31 3.5 1 .11-.78.42-1.31.76-1.61-2.67-.31-5.47-1.34-5.47-5.94 0-1.31.47-2.39 1.24-3.23-.13-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.29-1.23 3.29-1.23.66 1.66.25 2.88.12 3.18.78.84 1.24 1.92 1.24 3.23 0 4.61-2.81 5.63-5.49 5.93.44.38.82 1.11.82 2.24v3.27c0 .32.22.69.83.57A12 12 0 0 0 12 .5Z" />
        </svg>
        Developed by RZhurakovskiy
      </a>
      <a
        href="https://github.com/RZhurakovskiy/nexora-assistant-desktop"
        target="_blank"
        rel="noreferrer"
      >
        {tr("Репозиторий на GitHub")}
      </a>
    </details>
  );
}
