import { useEffect, useState } from "react";
export function SystemSettings() {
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
