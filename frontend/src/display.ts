import { tr } from "./i18n";
import { create } from "zustand";
export const fonts = [
  {
    value: "sans",
    get label() {
      return tr("Системный");
    },
  },
  {
    value: "serif",
    get label() {
      return tr("С засечками");
    },
  },
  {
    value: "mono",
    get label() {
      return tr("Моноширинный");
    },
  },
];
export const scales = [90, 100, 110, 125, 150];
export type Display = { font: string; scale: number; hideEmoji: boolean };
export function normalizeDisplay(value: Partial<Display>): Display {
  return {
    font: fonts.find((f) => f.value === value.font)?.value ?? "sans",
    scale: scales.find((s) => s === value.scale) ?? 100,
    hideEmoji: value.hideEmoji === true,
  };
}
export const useDisplay = create<Display>(() => normalizeDisplay({}));
function apply(next: Display) {
  document.documentElement.dataset.font = next.font;
  document.documentElement.style.setProperty(
    "--scale",
    String(next.scale / 100),
  );
  useDisplay.setState(next);
}
export function loadDisplay(imported?: Partial<Display>) {
  let value = imported;
  try {
    const saved = localStorage.getItem("nexora.display");
    if (saved) value = JSON.parse(saved) ?? imported;
  } catch {
    /* Используем настройки исходного клиента. */
  }
  apply(normalizeDisplay(value ?? {}));
}
export function updateDisplay(change: Partial<Display>) {
  const next = normalizeDisplay({ ...useDisplay.getState(), ...change });
  localStorage.setItem("nexora.display", JSON.stringify(next));
  apply(next);
}
export function withoutEmoji(value: string) {
  return value.replace(
    /(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)/gu,
    "",
  );
}
type Node = { type: string; value?: string; children?: Node[] };
// Обрабатываем только текст Markdown. Код, ссылки и исходная история не меняются.
export function filterEmoji() {
  function visit(node: Node) {
    if (node.type === "text" && node.value)
      node.value = withoutEmoji(node.value);
    node.children?.forEach(visit);
  }
  return visit;
}
