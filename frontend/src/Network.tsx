import { tr, locale } from "./i18n";
import { useEffect, useState } from "react";
import { Gauge } from "lucide-react";

export function Network() {
  const api = window.go?.profiles?.Startup;
  const [enabled, set] = useState<boolean>();
  const [error, warn] = useState("");
  const [country, show] = useState("");
  const [speed, report] = useState("");
  const [saving, save] = useState(false);
  const [running, run] = useState(false);
  useEffect(() => {
    api
      ?.CountryEnabled?.()
      .then(set)
      .catch(() => warn(tr("Не удалось прочитать настройки сети")));
  }, [api]);
  useEffect(() => {
    if (!enabled || !api) return;
    let current = true;
    show(tr("Определяем страну…"));
    api
      .Country()
      .then((code) => {
        if (current)
          show(
            code
              ? (new Intl.DisplayNames([locale()], { type: "region" }).of(
                  code,
                ) ?? code)
              : tr("Страна не определена"),
          );
      })
      .catch(() => {
        if (current) show(tr("Страна не определена"));
      });
    return () => {
      current = false;
    };
  }, [enabled, api]);
  async function change(value: boolean) {
    if (!api) return;
    save(true);
    warn("");
    try {
      await api.SetCountry(value);
      set(value);
    } catch {
      warn(tr("Настройка не сохранена"));
    } finally {
      save(false);
    }
  }
  async function test() {
    if (!api || running) return;
    run(true);
    report("");
    try {
      const speed = await api.TestSpeed();
      report(
        speed.toLocaleString(locale(), { maximumFractionDigits: 2 }) +
          (" " + tr("Мбит/с")),
      );
    } catch {
      report(tr("Не удалось измерить скорость"));
    } finally {
      run(false);
    }
  }
  return (
    <div className="system-settings">
      <label>
        <input
          type="checkbox"
          checked={enabled ?? false}
          disabled={enabled === undefined || saving}
          onChange={(e) => void change(e.target.checked)}
        />
        {tr("Показывать страну подключения")}
      </label>
      <p className="caption">
        {tr(
          "При включении Cloudflare определяет страну по IP при открытии настроек. Тест загрузит 4 МБ только по нажатию.",
        )}
      </p>
      {enabled && <output>{country}</output>}
      <button
        type="button"
        className="row"
        onClick={() => void test()}
        disabled={running || !api}
      >
        <Gauge />
        {running ? tr("Измеряем скорость…") : tr("Проверить скорость")}
      </button>
      {speed && <output>{speed}</output>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
