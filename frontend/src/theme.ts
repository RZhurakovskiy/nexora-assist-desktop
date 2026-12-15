import { useLayoutEffect, useState, useSyncExternalStore } from "react";

export type Theme =
  "system" | "dark" | "light" | "graphite" | "midnight" | "oled";

export function preference(value: string | null): Theme {
  return value === "dark" ||
    value === "light" ||
    value === "graphite" ||
    value === "midnight" ||
    value === "oled"
    ? value
    : "system";
}

export function isLight(theme: Theme, systemDark: boolean) {
  return theme === "system" ? !systemDark : theme === "light";
}

const query = "(prefers-color-scheme: dark)";
function subscribe(notify: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

export function useTheme(initial: string) {
  const [theme, setTheme] = useState(() =>
    preference(localStorage.getItem("theme") ?? initial),
  );
  const dark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
  );
  function choose(value: Theme) {
    localStorage.setItem("theme", value);
    setTheme(value);
  }
  useLayoutEffect(() => {
    document.documentElement.dataset.variant = theme;
    document.documentElement.dataset.palette = isLight(theme, dark)
      ? "light"
      : "dark";
  }, [theme, dark]);
  return { theme, choose };
}
