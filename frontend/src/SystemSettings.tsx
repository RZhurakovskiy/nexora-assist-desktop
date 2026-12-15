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
      warn("Не удалось сохранить оформление");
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
      .catch(() => warn("Не удалось прочитать настройки"));
  }, [api]);
  async function change(enabled: boolean) {
    if (!api || busy) return;
    wait(true);
    warn("");
    try {
      await api.SetNotifications(enabled);
      setNotify(enabled);
    } catch {
      warn("Не удалось сохранить настройки");
    } finally {
      wait(false);
    }
  }
  return (
    <div className="system-settings">
      <label className="emoji-switch">
        <span>
          Без эмодзи
          <small className="caption block">
            Скрывать эмодзи в тексте беседы
          </small>
        </span>
        <input
          aria-label="Без эмодзи"
          type="checkbox"
          checked={display.hideEmoji}
          onChange={(e) => apply({ hideEmoji: e.target.checked })}
        />
      </label>
      <div className="display-options">
        <div>
          <div className="caption">Шрифт беседы</div>
          <Picker
            icon={Type}
            label="Шрифт беседы"
            options={fonts}
            value={display.font}
            onChange={(font) => apply({ font })}
          />
        </div>
        <div>
          <div className="caption">Масштаб текста</div>
          <Picker
            icon={ZoomIn}
            label="Масштаб текста"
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
        Системные уведомления
      </label>
      <p className="caption">
        Без текста беседы. Отключите для тихого режима без звука и системных
        уведомлений.
      </p>
      <p className="caption">
        <kbd>Ctrl + N</kbd> Новый чат · <kbd>Ctrl + B</kbd> Боковая панель
      </p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
