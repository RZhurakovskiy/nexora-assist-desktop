import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { Check, Eye, EyeOff, LoaderCircle, RefreshCw, X } from "lucide-react";
import {
  claudeAPI,
  formFor,
  isClaude,
  modelLabel,
  updateClaude,
  type ClaudeProfile,
  type Form,
  type Usage,
} from "./claude";
import { tr, locale } from "./i18n";
import { codexError } from "./stream";

export function Provider({ id }: { id: string }) {
  const claude = isClaude(id);
  return (
    <span className="provider" data-claude={claude}>
      {claude ? "Claude" : "ChatGPT"}
    </span>
  );
}
const number = (n: number) =>
  n.toLocaleString(locale(), { maximumFractionDigits: 2 });
export function Balance({ usage }: { usage: Usage }) {
  const { remaining, size, spent, updated, verified } = usage;
  const percent =
    remaining !== null && size > 0
      ? Math.min(100, (remaining * 100) / size)
      : null;
  const date = updated
    ? new Date(updated * 1000).toLocaleString(locale(), {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";
  return (
    <span className="token-summary">
      <span>
        <span>{tr("Израсходовано")}</span>
        <b>{number(spent)}</b>
      </span>
      {remaining !== null && (
        <>
          <span>
            <span>{tr("Осталось")}</span>
            <b>{number(remaining)}</b>
          </span>
          {percent !== null && (
            <span className="balance-bar">
              <span className="quota-track">
                <span style={{ width: percent + "%" }} />
              </span>
              <b>{number(percent)}%</b>
            </span>
          )}
          <small>
            {verified ? tr("По данным API") : tr("Оценка")}
            {date && " · " + date}
          </small>
        </>
      )}
    </span>
  );
}

export function SyncBalance({ profile }: { profile: ClaudeProfile }) {
  const [busy, wait] = useState(false);
  const [message, set] = useState("");
  return (
    <>
      <button
        className="icon"
        aria-label={tr("Обновить баланс")}
        title={tr("Обновить баланс")}
        disabled={busy}
        onClick={async () => {
          wait(true);
          set("");
          try {
            const usage = await claudeAPI()!.Check(formFor(profile));
            if (usage.verified) updateClaude({ ...profile, usage });
            set(
              usage.verified
                ? tr("Баланс обновлён")
                : tr("API не сообщил новый баланс."),
            );
          } catch (e) {
            set(codexError(e));
          } finally {
            wait(false);
          }
        }}
      >
        <RefreshCw className={busy ? "motion-safe:animate-spin" : ""} />
      </button>
      {message && (
        <button className="balance-feedback" onClick={() => set("")}>
          {message}
          <X size={12} />
        </button>
      )}
    </>
  );
}

export type Panel = "add" | "edit" | "usage" | "first";
type Props = {
  mode: Panel;
  profile?: ClaudeProfile;
  close: () => void;
  save: (profile: ClaudeProfile) => void;
  chatGPT: () => void;
};
const empty: Form = {
  id: "",
  name: "",
  address: "https://api.anthropic.com",
  model: "claude-sonnet-5-5",
  bearer: false,
  key: "",
};
const models = [
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-opus-5-5",
  "claude-fable-5-2",
  "claude-sonnet-4-6",
  "claude-haiku-4-5-20251001",
  "claude-opus-4-6",
];
export function ClaudePanel({ mode, profile, close, save, chatGPT }: Props) {
  const editing = mode === "edit";
  const usage = mode === "usage";
  const [claude, pick] = useState(mode !== "add");
  const [form, set] = useState<Form>(() =>
    profile ? formFor(profile) : empty,
  );
  const [visible, reveal] = useState(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [checked, verify] = useState(false);
  const [size, resize] = useState(String(profile?.usage.size || ""));
  const [remaining, adjust] = useState("");
  const [rate, multiply] = useState(String(profile?.rates[form.model] ?? 1));
  const changed = editing && profile?.address !== form.address.trim();
  function change(patch: Partial<Form>) {
    set({ ...form, ...patch });
    verify(false);
    warn("");
  }
  async function run(check = false) {
    if (busy) return;
    warn("");
    wait(true);
    try {
      const api = claudeAPI()!;
      if (usage && profile) {
        const result = await api.Adjust(profile.id, {
          size: Number(size),
          remaining: remaining === "" ? null : Number(remaining),
          rate: Number(rate),
          reset: !size && !remaining && !!profile.usage.size,
        });
        updateClaude(result);
        close();
      } else if (check) {
        const current = await api.Check(form);
        if (profile && !form.key && current.verified)
          updateClaude({ ...profile, usage: current });
        verify(true);
      } else {
        save(await api.Save(form));
      }
    } catch (e) {
      warn(codexError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim fixed inset-0" />
        <Dialog.Content
          className="modal provider-panel"
          aria-describedby={undefined}
        >
          <Dialog.Title className="text-xl font-semibold">
            {usage
              ? tr("Расход токенов")
              : editing
                ? tr("Настроить подключение")
                : tr("Добавить профиль")}
          </Dialog.Title>
          <Dialog.Close
            className="icon absolute top-4 right-4"
            aria-label={tr("Закрыть")}
            disabled={busy}
          >
            <X />
          </Dialog.Close>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!claude) {
                close();
                chatGPT();
              } else void run();
            }}
          >
            <fieldset disabled={busy}>
              {mode === "add" && (
                <div className="provider-tabs">
                  {[false, true].map((c) => (
                    <button
                      type="button"
                      key={String(c)}
                      aria-pressed={claude === c}
                      onClick={() => {
                        pick(c);
                        warn("");
                      }}
                    >
                      <Provider id={c ? "claude-new" : ""} />
                    </button>
                  ))}
                </div>
              )}
              {!claude ? (
                <p className="caption">
                  {tr("Войдите в другой аккаунт ChatGPT в браузере.")}
                </p>
              ) : usage && profile ? (
                <>
                  <strong className="truncate">{profile.name}</strong>
                  <Balance usage={profile.usage} />
                  <div className="package-fields">
                    <label>
                      {tr("Размер пакета")}
                      <input
                        type="number"
                        min="1"
                        max="1000000000000000"
                        placeholder={tr("Не указан")}
                        value={size}
                        onChange={(e) => resize(e.target.value)}
                      />
                    </label>
                    <label>
                      {tr("Остаток сейчас")}
                      <input
                        type="number"
                        min="0"
                        step="any"
                        max={size || "1000000000000000"}
                        placeholder={String(profile.usage.remaining ?? size)}
                        value={remaining}
                        onChange={(e) => adjust(e.target.value)}
                      />
                    </label>
                  </div>
                  <p className="caption">
                    {tr(
                      "Укажите фактический остаток при пополнении или сверке. Если пакет новый, достаточно его размера.",
                    )}
                  </p>
                  <label>
                    {tr("Коэффициент модели")} · {modelLabel(profile.model)}
                    <input
                      type="number"
                      min="0.0001"
                      max="10000"
                      step="0.0001"
                      required
                      value={rate}
                      onChange={(e) => multiply(e.target.value)}
                    />
                  </label>
                  <p className="caption">
                    {tr(
                      "Коэффициент применяется только к новым запросам этой модели при расчёте остатка. Расход показывает токены API. Баланс поставщика имеет приоритет.",
                    )}
                  </p>
                </>
              ) : (
                <>
                  <label>
                    {tr("Название профиля")}
                    <input
                      autoFocus
                      maxLength={48}
                      required={editing}
                      placeholder={tr("Мой Claude")}
                      value={form.name}
                      onChange={(e) => change({ name: e.target.value })}
                    />
                  </label>
                  <label>
                    {tr("Адрес API")}
                    <input
                      required
                      type="url"
                      spellCheck={false}
                      value={form.address}
                      onChange={(e) => {
                        change({ address: e.target.value, key: "" });
                        reveal(false);
                      }}
                    />
                  </label>
                  {changed && (
                    <p className="caption">
                      {tr(
                        "Нужен новый ключ. Начнётся новая беседа, прежние останутся в истории.",
                      )}
                    </p>
                  )}
                  <label>
                    {tr("API-ключ")}
                    <span className="secret-entry">
                      <input
                        autoComplete="new-password"
                        spellCheck={false}
                        required={!editing || changed}
                        type={visible ? "text" : "password"}
                        value={form.key}
                        placeholder={
                          editing && !changed
                            ? tr("Сохранён в хранилище ОС")
                            : "sk-..."
                        }
                        onChange={(e) => change({ key: e.target.value })}
                      />
                      <button
                        type="button"
                        className="icon"
                        aria-label={
                          visible ? tr("Скрыть ключ") : tr("Показать ключ")
                        }
                        onClick={() => reveal(!visible)}
                      >
                        {visible ? <EyeOff /> : <Eye />}
                      </button>
                    </span>
                  </label>
                  <p className="caption">
                    {tr(
                      "Ключ хранится в хранилище ОС. Запросы и ключ отправляются на указанный адрес API.",
                    )}
                  </p>
                  <label>
                    {tr("Модель по умолчанию")}
                    <input
                      list="claude-models"
                      required
                      spellCheck={false}
                      value={form.model}
                      onChange={(e) => change({ model: e.target.value })}
                    />
                  </label>
                  <datalist id="claude-models">
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {modelLabel(m)}
                      </option>
                    ))}
                  </datalist>
                  <details>
                    <summary>
                      {tr("Авторизация")} ·{" "}
                      {form.bearer ? "Bearer" : "x-api-key"}
                    </summary>
                    <label className="bearer">
                      <input
                        type="checkbox"
                        checked={form.bearer}
                        onChange={(e) => change({ bearer: e.target.checked })}
                      />
                      Authorization: Bearer
                    </label>
                  </details>
                  <button
                    type="button"
                    className="row probe"
                    onClick={() => void run(true)}
                  >
                    {checked ? <Check /> : <RefreshCw />}
                    {checked
                      ? tr("Подключение проверено")
                      : tr("Проверить подключение")}
                  </button>
                </>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="provider-submit">
                <Dialog.Close type="button" className="row">
                  {tr("Отмена")}
                </Dialog.Close>
                <button type="submit" className="row new">
                  {busy && (
                    <LoaderCircle className="motion-safe:animate-spin" />
                  )}
                  {!claude
                    ? tr("Войти через ChatGPT")
                    : editing || usage
                      ? tr("Сохранить")
                      : tr("Добавить профиль")}
                </button>
              </div>
            </fieldset>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
