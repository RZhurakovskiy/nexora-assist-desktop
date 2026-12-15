import { useState } from "react";
export function profileName(p: { id: string; name: string }, index: number) {
  return (
    localStorage.getItem("profile.name." + p.id) ||
    (p.name && !p.name.includes("@") ? p.name : "Профиль " + (index + 1))
  );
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
  return (
    <form
      className="personal"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        localStorage.setItem("profile.name." + id, value.trim());
        rename(value.trim());
      }}
    >
      <label>
        Имя профиля
        <input
          maxLength={48}
          required
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button disabled={!value.trim() || name === value.trim()}>
        Сохранить
      </button>
    </form>
  );
}
export function About() {
  return (
    <details className="extra">
      <summary>О приложении</summary>
      <strong>Nexora Assist Desktop · 0.1.0</strong>
      <p>
        Беседы с ChatGPT, работа над проектами с Codex и просмотр сайтов во
        встроенном браузере.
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
