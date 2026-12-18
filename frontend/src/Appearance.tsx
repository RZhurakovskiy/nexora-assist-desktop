import { useState } from "react";
export function profileName(p: { id: string; name: string }, index: number) {
  const custom = localStorage.getItem("profile.name." + p.id);
  if (custom) return custom;
  const name = p.name?.trim();
  if (!name || name === "Новый аккаунт") return "Профиль " + (index + 1);
  return name.includes("@")
    ? name.split("@")[0] || "Профиль " + (index + 1)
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
          await window.go!.codex!.Accounts!.RenameProfile(id, label);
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
        Имя профиля
        <input
          maxLength={48}
          disabled={saving}
          required
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button disabled={saving || !value.trim() || name === value.trim()}>
        {saving ? "Сохраняем…" : "Сохранить"}
      </button>
      {error && <span role="alert">Не удалось сохранить имя профиля.</span>}
    </form>
  );
}
export function About() {
  return (
    <details className="extra">
      <summary>О приложении</summary>
      <strong>Nexora Assistant Desktop · 0.1.0</strong>
      <p>
        Беседы с ChatGPT, работа над проектами с Nexora Code и просмотр сайтов
        во встроенном браузере.
      </p>
      <p>Автор и разработчик · Roman Zhurakovskiy</p>
      <a
        href="https://github.com/RZhurakovskiy/nexora-assist-desktop"
        target="_blank"
        rel="noreferrer"
      >
        Репозиторий на GitHub
      </a>
    </details>
  );
}
