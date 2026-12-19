import { useEffect, useState } from "react";
import { create } from "zustand";
import { ExternalLink, ArrowDownToLine, RefreshCw, Undo2 } from "lucide-react";
import { locale, tr } from "./i18n";
import { codexError } from "./stream";

export type UpdateState = {
  version: string;
  engine: string;
  candidate: string;
  appUpdate: string;
  latest: string;
  checked: number;
  auto: boolean;
  background: boolean;
  previous: string;
  downloaded: boolean;
  appAvailable: boolean;
  appReady: boolean;
  phase: string;
  percent: number;
  notice: string;
  error: string;
};
export type UpdateApi = {
  Status(): Promise<UpdateState>;
  Check(): Promise<void>;
  Preferences(auto: boolean, background: boolean): Promise<void>;
  OpenRelease(app: boolean): Promise<void>;
  DownloadApp(): Promise<void>;
  ApplyApp(): Promise<void>;
  Install(): Promise<void>;
  Cancel(): Promise<void>;
  Rollback(): Promise<void>;
};
const service = () => window.go?.updates?.Service;
const status = create<{ data?: UpdateState }>(() => ({}));
async function read() {
  const data = await service()?.Status();
  if (data) status.setState({ data });
}
function pollUpdates(failed?: (message: string) => void) {
  let active = true,
    timer: number;
  async function poll() {
    try {
      await read();
    } catch (e) {
      if (active) failed?.(codexError(e));
    }
    if (active)
      timer = window.setTimeout(
        poll,
        status.getState().data?.phase ? 350 : 7000,
      );
  }
  void poll();
  return () => {
    active = false;
    clearTimeout(timer);
  };
}
export function UpdateBadge() {
  const data = status((s) => s.data);
  const [hidden, hide] = useState("");
  useEffect(() => {
    if (!service()) return;
    return pollUpdates();
  }, []);
  const notice = [
    data?.appUpdate && "Nexora " + data.appUpdate,
    data?.candidate && "Codex " + data.candidate,
  ]
    .filter(Boolean)
    .join(" · ");
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => hide(notice), 9000);
    return () => clearTimeout(t);
  }, [notice]);
  if (!notice) return null;
  return (
    <>
      <span className="update-badge" title={notice} />
      {hidden !== notice && (
        <span className="update-toast" role="status">
          {tr("Доступно обновление")} · {notice}
        </span>
      )}
    </>
  );
}
const phases: Record<string, string> = {
  checking: "Проверка обновлений…",
  app: "Загрузка Nexora…",
  downloading: "Загрузка Codex…",
  waiting: "Ожидание завершения задач…",
  switching: "Проверка запуска Codex…",
  verifying: "Проверка пакета…",
};
export function Updates() {
  const s = status((state) => state.data);
  const [error, warn] = useState("");
  const api = service();
  useEffect(() => {
    if (api) return pollUpdates(warn);
  }, [api, !!s?.phase]);
  if (!s || !api) return <p>{error || tr("Нет данных")}</p>;
  async function perform(action: () => Promise<void>) {
    warn("");
    try {
      await action();
      await read();
    } catch (e) {
      warn(codexError(e));
    }
  }
  const busy = !!s.phase;
  return (
    <div className="updates">
      <label>
        <input
          type="checkbox"
          checked={s.auto}
          onChange={(e) =>
            void perform(() => api.Preferences(e.target.checked, s.background))
          }
        />
        {tr("Проверять обновления в фоне")}
      </label>
      <div className="update-line">
        <span>
          {tr("Последняя проверка")} ·{" "}
          {s.checked
            ? new Date(s.checked * 1000).toLocaleString(locale())
            : tr("Нет данных")}
        </span>
        <button
          className="row"
          disabled={busy}
          onClick={() => void perform(() => api.Check())}
        >
          <RefreshCw />
          {tr("Проверить")}
        </button>
      </div>
      {[true, false].map((app) => {
        const next = app ? s.appUpdate : s.candidate;
        return (
          <section className="update-card" key={String(app)}>
            <div className="update-line">
              <strong>{app ? "Nexora Assistant" : tr("Ядро Codex")}</strong>
              <button
                className="row"
                onClick={() => void perform(() => api.OpenRelease(app))}
              >
                {tr("История изменений")}
                <ExternalLink />
              </button>
            </div>
            <div className="update-line">
              <span>
                {tr("Установлено")} · {app ? s.version : s.engine}
              </span>
              {next ? (
                <b>
                  {tr("Доступно")} · {next}
                </b>
              ) : s.checked && !s.error ? (
                <span>{tr("Обновлений нет")}</span>
              ) : null}
            </div>
            {!app && s.latest && s.latest !== s.engine && s.latest !== next && (
              <p>
                {tr("Версия npm")} · {s.latest}
              </p>
            )}
            {app && next && !s.appAvailable && (
              <p>{tr("Нет проверенного пакета для этой системы.")}</p>
            )}
            {app && s.appReady && (
              <p>
                {tr(
                  "Приложение закроется. После установки запустите Nexora снова.",
                )}
              </p>
            )}
            {next && (!app || s.appAvailable) && (
              <button
                className="row new"
                disabled={busy}
                onClick={() =>
                  void perform(() =>
                    app
                      ? s.appReady
                        ? api.ApplyApp()
                        : api.DownloadApp()
                      : api.Install(),
                  )
                }
              >
                <ArrowDownToLine />
                {app
                  ? s.appReady
                    ? tr("Закрыть и установить")
                    : tr("Скачать")
                  : tr("Установить обновление")}
              </button>
            )}
            {!app && s.previous && (
              <button
                className="row"
                disabled={busy}
                onClick={() => void perform(() => api.Rollback())}
              >
                <Undo2 />
                {tr("Вернуть версию")} {s.previous}
              </button>
            )}
          </section>
        );
      })}
      {busy && (
        <div role="status">
          {tr(phases[s.phase] || s.phase)}
          <progress max={100} value={s.percent || undefined} />
          {!["switching", "verifying"].includes(s.phase) && (
            <button
              className="row"
              onClick={() => void perform(() => api.Cancel())}
            >
              {tr("Отменить")}
            </button>
          )}
        </div>
      )}
      {s.notice && <p role="status">{tr(s.notice)}</p>}
      {(error || s.error) && <p role="alert">{tr(error || s.error)}</p>}
    </div>
  );
}
