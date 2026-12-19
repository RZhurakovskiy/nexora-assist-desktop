import { tr, locale } from "./i18n";
import { useEffect, useState } from "react";
import { refresh, useSessions, type Quota, type Snapshot } from "./sessions";
import { useWindowVisible } from "./visibility";
import { Gauge, RefreshCw, TimerReset, X } from "lucide-react";
import "./quota.css";

export function period(minutes: number | undefined, fallback: string) {
  if (!minutes || minutes < 0) return fallback;
  if (minutes === 10080) return tr("Неделя");
  if (minutes === 300) return tr("5 часов");
  if (minutes % 1440 === 0) return minutes / 1440 + (" " + tr("дн."));
  if (minutes % 60 === 0) return minutes / 60 + (" " + tr("ч"));
  return minutes + (" " + tr("мин"));
}
export function timeLeft(reset: number, now: number) {
  const min = Math.ceil((reset * 1000 - now) / 60000);
  if (min <= 0) return tr("Сброс");
  const hours = Math.floor(min / 60);
  if (min < 60) return min + (" " + tr("мин"));
  if (hours < 24)
    return (
      hours +
      (" " + tr("ч")) +
      (min % 60 ? " " + (min % 60) + (" " + tr("м")) : "")
    );
  return (
    Math.floor(hours / 24) +
    (" " + tr("дн.")) +
    (hours % 24 ? " " + (hours % 24) + (" " + tr("ч")) : "")
  );
}
export function outdated(w: Snapshot, now: number) {
  return (
    w.stale ||
    now - w.received >= 15 * 60 * 1000 ||
    !!(w.resetsAt && w.resetsAt * 1000 <= now)
  );
}
// Одни часы для профилей и предупреждения, даже когда панель свёрнута.
export function useQuotaClock() {
  const visible = useWindowVisible();
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!visible) return;
    function update() {
      const time = Date.now();
      tick(time);
      for (const [id, s] of Object.entries(useSessions.getState())) {
        if (
          s.phase === "ready" &&
          s.quota &&
          Object.values(s.quota).some((w) => !w.stale && outdated(w, time))
        )
          void refresh(id);
      }
    }
    update();
    const timer = setInterval(update, 60000);
    return () => clearInterval(timer);
  }, [visible]);
  return now;
}

export function spentPercent(used: number) {
  if (used > 0 && used < 0.01)
    return "<" + (0.01).toLocaleString(locale()) + "%";
  return (
    Math.min(100, Math.max(0, used)).toLocaleString(locale(), {
      maximumFractionDigits: 2,
    }) + "%"
  );
}
export function meterColor(used: number) {
  return used >= 90 ? "#e95058" : used >= 70 ? "#ed922b" : "#24ab7a";
}
function percentage(left: number) {
  if (left > 0 && left < 1) return "<1%";
  if (left > 99 && left < 100) return ">99%";
  return Math.round(left) + "%";
}

export function limitNotice(quota: Quota | undefined, now: number) {
  const windows = (["primary", "secondary"] as const).flatMap((key) => {
    const w = quota?.[key];
    if (!w || w.usedPercent == null || w.usedPercent < 90 || outdated(w, now))
      return [];
    const name = period(
      w.windowDurationMins,
      key === "primary" ? tr("Основной лимит") : tr("Дополнительный лимит"),
    );
    const reset = w.resetsAt;
    return [{ key, name, left: 100 - w.usedPercent, reset }];
  });
  if (!windows.length) return;
  const lowest = Math.min(...windows.map((w) => w.left));
  const important = windows.filter((w) => w.left === lowest);
  return {
    expired: lowest === 0,
    title:
      lowest === 0
        ? important.length > 1
          ? tr("Лимиты исчерпаны")
          : tr("Лимит исчерпан")
        : tr("Осталось") + " " + percentage(lowest) + (" " + tr("лимита")),
    key: important.map((w) => w.key + "-" + w.reset).join("/"),
    details: important.map(
      (w) =>
        w.name +
        (w.reset
          ? " " + tr("· Сброс через") + " " + timeLeft(w.reset, now)
          : ""),
    ),
  };
}

export function QuotaNotice({ owner, now }: { owner: string; now: number }) {
  const session = useSessions((state) => state[owner]);
  const [hidden, hide] = useState("");
  const notice = limitNotice(session?.quota, now);
  if (
    session?.phase !== "ready" ||
    !notice ||
    (!notice.expired && hidden === notice.key)
  )
    return null;
  const Icon = notice.expired ? TimerReset : Gauge;
  const loading = !!session.limitsRequest;
  return (
    <div className="quota-notice" data-exhausted={notice.expired}>
      <span className="quota-symbol">
        <Icon aria-hidden />
      </span>
      <div
        className="min-w-0 flex-1"
        role={notice.expired ? "alert" : "status"}
      >
        <strong>{notice.title}</strong>
        {notice.details.map((line, i) => (
          <span key={i}>{line}</span>
        ))}
      </div>
      <RefreshLimits owner={owner} loading={loading} />
      {!notice.expired && (
        <button
          className="icon"
          type="button"
          title={tr("Скрыть предупреждение")}
          aria-label={tr("Скрыть предупреждение")}
          onClick={() => hide(notice.key)}
        >
          <X />
        </button>
      )}
    </div>
  );
}

export function RefreshLimits({
  owner,
  loading,
}: {
  owner: string;
  loading: boolean;
}) {
  return (
    <button
      className="icon"
      type="button"
      disabled={loading}
      aria-busy={loading}
      title={tr("Обновить лимиты")}
      aria-label={tr("Обновить лимиты")}
      onClick={() => void refresh(owner)}
    >
      <RefreshCw className={loading ? "motion-safe:animate-spin" : undefined} />
    </button>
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
  const used = data.usedPercent!;
  return (
    <span
      className="quota"
      data-level={
        stale ? "stale" : left <= 10 ? "low" : left <= 30 ? "medium" : "ok"
      }
    >
      <span className="quota-line">
        <span>{title}</span>
        <b>{spentPercent(used)}</b>
        {stale ? (
          <span className="reset">{tr("Устарело")}</span>
        ) : (
          !!reset && (
            <span
              className="reset"
              title={
                tr("Сброс") +
                " " +
                new Date(reset * 1000).toLocaleString(locale())
              }
            >
              <TimerReset aria-hidden />
              <span className="sr-only">{tr("Сброс через")} </span>
              {timeLeft(reset, now)}
            </span>
          )
        )}
      </span>
      <span className="quota-track" aria-hidden>
        <span style={{ width: used + "%", background: meterColor(used) }} />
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
        {loading ? tr("Загружаем лимиты…") : tr("Лимиты недоступны")}
      </span>
    );
  return (
    <span className="meters">
      <span className="sr-only">{tr("Остаток лимитов")}</span>
      {quota.primary && (
        <Meter data={quota.primary} label={tr("Основной")} now={now} />
      )}
      {quota.secondary && (
        <Meter data={quota.secondary} label={tr("Доп.")} now={now} />
      )}
    </span>
  );
}
