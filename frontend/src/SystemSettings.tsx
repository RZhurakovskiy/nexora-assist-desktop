import { tr } from "./i18n";
import { Type, ZoomIn } from "lucide-react";
import { Picker } from "./Picker";
import {
  fonts,
  scales,
  updateDisplay,
  useDisplay,
  type Display,
} from "./display";
import { useEffect, useState } from "react";
export function SystemSettings() {
  const display = useDisplay();
  function apply(change: Partial<Display>) {
    try {
      updateDisplay(change);
      warn("");
    } catch {
      warn(tr("Не удалось сохранить оформление"));
    }
  }
  const api = window.go?.profiles?.Startup;
  const [notify, setNotify] = useState<boolean>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    api
      ?.NotificationsEnabled?.()
      .then(setNotify)
      .catch(() => warn(tr("Не удалось прочитать настройки")));
  }, [api]);
  async function change(enabled: boolean) {
    if (!api || busy) return;
    wait(true);
    warn("");
    try {
      await api.SetNotifications(enabled);
      setNotify(enabled);
    } catch {
      warn(tr("Не удалось сохранить настройки"));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="system-settings">
      <label className="emoji-switch">
        <span>
          {tr("Без эмодзи")}
          <small className="caption block">
            {tr("Скрывать эмодзи в тексте беседы")}
          </small>
        </span>
        <input
          aria-label={tr("Без эмодзи")}
          type="checkbox"
          checked={display.hideEmoji}
          onChange={(e) => apply({ hideEmoji: e.target.checked })}
        />
      </label>
      <div className="display-options">
        <div>
          <div className="caption">{tr("Шрифт беседы")}</div>
          <Picker
            icon={Type}
            label={tr("Шрифт беседы")}
            options={fonts}
            value={display.font}
            onChange={(font) => apply({ font })}
          />
        </div>
        <div>
          <div className="caption">{tr("Масштаб текста")}</div>
          <Picker
            icon={ZoomIn}
            label={tr("Масштаб текста")}
            options={scales.map((s) => ({ value: String(s), label: s + "%" }))}
            value={String(display.scale)}
            onChange={(s) => apply({ scale: Number(s) })}
          />
        </div>
      </div>

      <label>
        <input
          type="checkbox"
          checked={notify ?? false}
          disabled={busy || notify === undefined}
          onChange={(e) => void change(e.target.checked)}
        />{" "}
        {tr("Системные уведомления")}
      </label>
      <p className="caption">
        {tr(
          "Без текста беседы. Отключите для тихого режима без звука и системных уведомлений.",
        )}
      </p>
      <p className="caption">
        <kbd>Ctrl + N</kbd> {tr("Новый чат ·")} <kbd>Ctrl + B</kbd>{" "}
        {tr("Боковая панель")}
      </p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
