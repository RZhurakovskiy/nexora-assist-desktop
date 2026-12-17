import type { Quota, Snapshot } from "./sessions";
import { TimerReset } from "lucide-react";

export function period(minutes: number | undefined, fallback: string) {
  if (!minutes || minutes < 0) return fallback;
  if (minutes === 10080) return "Неделя";
  if (minutes === 300) return "5 часов";
  if (minutes % 1440 === 0) return minutes / 1440 + " дн.";
  if (minutes % 60 === 0) return minutes / 60 + " ч";
  return minutes + " мин";
}
export function timeLeft(reset: number, now: number) {
  const min = Math.ceil((reset * 1000 - now) / 60000);
  if (min <= 0) return "Сброс";
  const hours = Math.floor(min / 60);
  if (min < 60) return min + " мин";
  if (hours < 24)
    return hours + " ч" + (min % 60 ? " " + (min % 60) + " м" : "");
  return (
    Math.floor(hours / 24) +
    " дн." +
    (hours % 24 ? " " + (hours % 24) + " ч" : "")
  );
}
export function outdated(w: Snapshot, now: number) {
  return (
    w.stale ||
    now - w.received >= 15 * 60 * 1000 ||
    !!(w.resetsAt && w.resetsAt * 1000 <= now)
  );
}
function Meter({
  data,
  label,
  now,
}: {
  data: Snapshot;
  label: string;
  now: number;
}) {
  const left = 100 - data.usedPercent!;
  const stale = outdated(data, now);
  const title = period(data.windowDurationMins, label);
  const reset = data.resetsAt;
  const remaining =
    left > 0 && left < 1
      ? "<1%"
      : left > 99 && left < 100
        ? ">99%"
        : Math.round(left) + "%";
  return (
    <span
      className="quota"
      data-level={
        stale ? "stale" : left <= 10 ? "low" : left <= 30 ? "medium" : "ok"
      }
    >
      <span className="quota-line">
        <span>{title}</span>
        <b>{remaining}</b>
        {stale ? (
          <span className="reset">Устарело</span>
        ) : (
          !!reset && (
            <span
              className="reset"
              title={"Сброс " + new Date(reset * 1000).toLocaleString("ru")}
            >
              <TimerReset aria-hidden />
              <span className="sr-only">Сброс через </span>
              {timeLeft(reset, now)}
            </span>
          )
        )}
      </span>
      <span className="quota-track" aria-hidden>
        <span style={{ width: left + "%" }} />
      </span>
    </span>
  );
}
export function Meters({
  quota,
  now,
  loading,
}: {
  quota?: Quota;
  now: number;
  loading?: boolean;
}) {
  if (!quota?.primary && !quota?.secondary)
    return (
      <span className="profile-domain">
        {loading ? "Загружаем лимиты…" : "Лимиты недоступны"}
      </span>
    );
  return (
    <span className="meters">
      <span className="sr-only">Остаток лимитов</span>
      {quota.primary && (
        <Meter data={quota.primary} label="Основной" now={now} />
      )}
      {quota.secondary && (
        <Meter data={quota.secondary} label="Доп." now={now} />
      )}
    </span>
  );
}
