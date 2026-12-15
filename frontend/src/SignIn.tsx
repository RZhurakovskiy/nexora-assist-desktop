import { Picker } from "./Picker";
import { CircleUserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { forProfile, type Connection, type Profile } from "./stream";
import ribbon from "./ribbon.svg";

type Props = {
  owner: string;
  profiles: Profile[];
  active: number;
  restore: boolean;
  switchProfile: (id: string) => void;
  connected: (session: Connection) => void;
};

export function SignIn({
  owner,
  profiles,
  active,
  restore,
  switchProfile,
  connected,
}: Props) {
  const [phase, setPhase] = useState<"checking" | "ready" | "login">(
    restore ? "checking" : "ready",
  );
  const [error, setError] = useState("");
  const api = forProfile(owner);
  const busy = phase !== "ready";

  async function connect(login: boolean) {
    if (!api) return;
    setError("");
    setPhase(login ? "login" : "checking");
    try {
      connected(await api.Connect(active, login));
    } catch (e) {
      const reason = e instanceof Error ? e.message : e;
      if (
        reason !== "context canceled" &&
        (login || reason !== "Необходимо войти в профиль.")
      ) {
        setError(
          login
            ? "Не удалось войти. Попробуйте ещё раз."
            : "Не удалось восстановить сеанс. Войдите снова.",
        );
      }
      setPhase("ready");
    }
  }

  useEffect(() => {
    if (restore && api) void connect(false);
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <section className="flex w-full max-w-xs flex-col items-center text-center">
        <img src={ribbon} alt="" width="76" height="76" />
        <h1 className="brand mt-4">
          Nexora <b>Assist</b>
        </h1>
        <p className="caption mt-2 mb-6" role="status">
          {!api
            ? "Не удалось подключиться. Перезапустите приложение."
            : phase === "checking"
              ? "Восстанавливаем сеанс…"
              : phase === "login"
                ? "Завершите вход в браузере."
                : "Войдите, чтобы начать общение или продолжить свои беседы."}
        </p>
        {profiles.length > 1 && (
          <Picker
            label="Активный профиль"
            className="mb-3 w-full"
            icon={CircleUserRound}
            disabled={busy}
            value={owner}
            onChange={switchProfile}
            options={profiles.map((p, i) => ({
              value: p.id,
              label: i + 1 + ". " + (p.name || "Профиль"),
            }))}
          />
        )}
        {api &&
          (busy ? (
            <button
              className="row justify-center"
              onClick={() =>
                void api
                  .Cancel("")
                  .catch(() => setError("Не удалось отменить вход."))
              }
            >
              Отменить
            </button>
          ) : (
            <button
              className="row new justify-center"
              onClick={() => void connect(true)}
            >
              Войти через ChatGPT <ArrowUpRight />
            </button>
          ))}
        {error && (
          <p className="caption mt-3" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
