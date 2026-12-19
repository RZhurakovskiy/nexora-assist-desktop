import { isClaude } from "./claude";
import { LanguageSettings } from "./LanguageSettings";
import { tr } from "./i18n";
import { Profiles } from "./Profiles";
import { ArrowUpRight, RotateCw } from "lucide-react";
import { forProfile, type Profile } from "./stream";
import { connectProfile, useSessions } from "./sessions";
import ribbon from "./ribbon.svg";

export function SignIn({
  now,
  owner,
  profiles,
  switchProfile,
  wanted,
  addClaude,
  storageError,
}: {
  now: number;
  addClaude?: () => void;
  storageError: boolean;
  owner: string;
  profiles: Profile[];
  switchProfile: (id: string) => void;
  wanted: string;
}) {
  const session = useSessions((s) => s[owner]);
  const api = forProfile(owner);
  const phase = session?.phase;
  const login = phase === "login";
  const retry = phase === "error";
  const Icon = login ? ArrowUpRight : RotateCw;
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <section className="flex w-full max-w-xs flex-col items-center text-center">
        <div
          className="connection-mark"
          data-loading={!!api && !login && !retry}
        >
          <img src={ribbon} alt="" width="76" height="76" />
        </div>
        <h1 className="brand mt-4">
          Nexora <b>Assistant</b>
        </h1>
        <p className="caption mt-2 mb-6" role="status">
          {!api
            ? tr("Не удалось подключиться. Перезапустите приложение.")
            : phase === "authorizing"
              ? tr("Завершите вход в браузере.")
              : login
                ? tr("Войдите, чтобы продолжить свои беседы.")
                : retry
                  ? tr("Не удалось подключить профиль.")
                  : tr("Подключаем профили…")}
        </p>
        {(profiles.length > 1 || profiles.some((p) => p.id !== owner)) && (
          <Profiles
            now={now}
            profiles={profiles}
            owner={owner}
            disabled={phase === "authorizing"}
            onChange={switchProfile}
            wanted={wanted}
          />
        )}
        {session?.error && (
          <p role="alert" className="caption mb-3">
            {session.error}
          </p>
        )}
        {api &&
          (login || retry ? (
            <button
              className="row new justify-center"
              onClick={() =>
                isClaude(owner)
                  ? addClaude?.()
                  : void connectProfile(owner, login)
              }
            >
              {isClaude(owner)
                ? tr("Подключить API-ключ")
                : login
                  ? tr("Войти через ChatGPT")
                  : tr("Повторить подключение")}
              <Icon />
            </button>
          ) : (
            <button
              className="row justify-center"
              onClick={() => void api.Cancel("")}
            >
              {tr("Отменить")}
            </button>
          ))}
        {storageError && (
          <p role="alert">
            {tr("Не удалось прочитать или сохранить данные API-профиля.")}
          </p>
        )}
        {addClaude && !isClaude(owner) && (login || retry) && (
          <button className="row justify-center mt-2" onClick={addClaude}>
            {tr("Подключить API-ключ")}
          </button>
        )}
        <LanguageSettings compact />
      </section>
    </main>
  );
}
