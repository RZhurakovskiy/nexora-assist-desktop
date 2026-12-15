import { useState, useLayoutEffect } from "react";
import {
  useDisplay,
  updateDisplay,
  normalizeDisplay,
  type Display,
} from "./display";
import { preference, type Theme } from "./theme";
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
type Visual = { version: 1; theme: Theme; width: number; display: Display };
export function parseVisual(text: string): Visual {
  const v = JSON.parse(text),
    d = normalizeDisplay(v.display);
  if (
    v.version !== 1 ||
    preference(v.theme) !== v.theme ||
    !Number.isInteger(v.width) ||
    (v.width !== 0 && (v.width < 222 || v.width > 360)) ||
    d.scale !== v.display.scale ||
    d.font !== v.display.font ||
    d.hideEmoji !== v.display.hideEmoji
  )
    throw Error();
  return { version: 1, theme: v.theme, width: v.width, display: d };
}
export function usePanel() {
  const [width, setWidth] = useState(
    () => Number(localStorage.getItem("sidebar.width")) || 0,
  );
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    if (width >= 222 && width <= 360)
      root.setProperty("--sidebar", width + "px");
    else root.removeProperty("--sidebar");
    localStorage.setItem("sidebar.width", String(width));
  }, [width]);
  return { width, setWidth };
}
export function Appearance({
  theme,
  choose,
  width,
  setWidth,
}: {
  theme: Theme;
  choose: (t: Theme) => void;
  width: number;
  setWidth: (n: number) => void;
}) {
  const [message, notify] = useState("");
  const display = useDisplay();
  function save() {
    const a = document.createElement("a");
    a.download = "nexora-theme.json";
    a.href =
      "data:application/json;charset=utf-8," +
      encodeURIComponent(
        JSON.stringify({ version: 1, width, theme, display }, null, 2),
      );
    a.click();
  }
  return (
    <details className="extra">
      <summary>Панель и перенос оформления</summary>
      <label>
        Ширина панели · {width ? width + " px" : "Авто"}
        <input
          type="range"
          min={222}
          max={360}
          value={width || 260}
          onChange={(e) => setWidth(+e.target.value)}
        />
      </label>
      <div>
        <button onClick={() => setWidth(0)}>Авто</button>
        <button onClick={save}>Экспорт JSON</button>
        <label className="upload">
          Импорт JSON
          <input
            className="sr-only"
            type="file"
            accept=".json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                if (file.size > 8192) throw Error();
                const v = parseVisual(await file.text());
                choose(v.theme);
                setWidth(v.width);
                updateDisplay(v.display);
                notify("Оформление применено");
              } catch {
                notify("Проверьте версию и параметры файла оформления.");
              }
            }}
          />
        </label>
      </div>
      <p role="status">{message}</p>
    </details>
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
