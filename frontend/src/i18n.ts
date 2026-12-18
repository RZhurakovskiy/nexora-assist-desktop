import i18n from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";

export const languages = {
  ru: "Русский",
  en: "English",
};
export type Language = keyof typeof languages;
export type Preference = Language | "auto";
export const codes = Object.keys(languages) as Language[];
function read(key: string): Language | undefined {
  try {
    const value = localStorage.getItem("nexora." + key);
    if (codes.includes(value as Language)) return value as Language;
  } catch {
    /* Storage is optional in private windows. */
  }
  return undefined;
}
function save(key: string, value: Preference) {
  try {
    localStorage.setItem("nexora." + key, value);
  } catch {
    /* Keep the in-memory preference. */
  }
}
export let interfaceChoice = read("language") ?? "ru";
export let replyChoice: Preference = read("replyLanguage") ?? "auto";
export function locale() {
  return interfaceChoice;
}
const dictionaries = import.meta.glob<Record<string, string>>(
  "../../internal/locales/*.json",
  { eager: true, import: "default" },
);
const resources = Object.fromEntries(
  Object.entries(dictionaries).map(([file, translation]) => [
    file.split("/").pop()!.replace(".json", ""),
    { translation },
  ]),
);
void i18n.use(initReactI18next).init({
  lng: locale(),
  fallbackLng: "ru",
  resources,
  initAsync: false,
  keySeparator: false,
  nsSeparator: false,
  load: "currentOnly",
  interpolation: { escapeValue: false },
});
export function tr(key: string): string {
  if (!key || !Object.hasOwn(resources.en.translation, key)) return key;
  return i18n.t(key);
}
export function useLanguage() {
  return useTranslation().i18n.language;
}
export function syncLanguage() {
  const code = locale();
  document.documentElement.lang = code;
  void window.go?.profiles?.Startup?.SetLanguage?.(code);
  void i18n.changeLanguage(code);
}
export function chooseLanguage(value: Preference, reply: boolean) {
  if (reply) {
    save("replyLanguage", value);
    replyChoice = value;
  } else if (value !== "auto") {
    save("language", value);
    interfaceChoice = value;
    syncLanguage();
  }
}
