import * as Dialog from "@radix-ui/react-dialog";
import { useState, useEffect } from "react";
import {
  Cpu,
  Check,
  Search,
  SlidersHorizontal,
  GraduationCap,
  X,
  FolderOpen,
} from "lucide-react";
import {
  catalog,
  family,
  modelLabel,
  spec,
  claudeAPI,
  updateClaude,
  type ClaudeProfile,
  type Options,
  type Model,
} from "./claude";
import { tr } from "./i18n";
import { codexError } from "./stream";
import { useChat, type Thread } from "./store";
import { Picker } from "./Picker";

const modes = { text: "Чат", image: "Изображения", video: "Видео" };
export function ModelList({
  models,
  current,
  choose,
  rates = {},
}: {
  models: Model[];
  current: string;
  choose: (id: string) => void;
  rates?: Record<string, number>;
}) {
  const [query, filter] = useState("");
  const groups = new Map<string, Model[]>();
  for (const m of models) {
    const key = family(m.id);
    if (
      !(key + " " + m.id + " " + modelLabel(m.id))
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
      continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  return (
    <div className="model-list">
      <div className="model-search">
        <Search size={16} />
        <input
          aria-label={tr("Поиск модели")}
          placeholder={tr("Поиск модели")}
          value={query}
          onChange={(e) => filter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />
      </div>
      <div className="model-scroll">
        {Array.from(groups, ([key, list]) => (
          <div key={key}>
            <h4>{key}</h4>
            {list.map((m) => {
              const rate = rates[m.id] || m.token_multiplier;
              return (
                <button
                  type="button"
                  className="row"
                  key={m.id}
                  title={m.id}
                  aria-pressed={current === m.id}
                  onClick={() => choose(m.id)}
                >
                  <span className="truncate">{modelLabel(m.id)}</span>
                  {rate ? <small>×{rate}</small> : null}
                  {current === m.id && <Check size={16} />}
                </button>
              );
            })}
          </div>
        ))}
        {!groups.size && <p>{tr("Модели не найдены")}</p>}
      </div>
    </div>
  );
}
export function ApiControls({
  p,
  t,
  disabled,
  warn,
}: {
  p: ClaudeProfile;
  t: Thread;
  disabled: boolean;
  warn: (s: string) => void;
}) {
  const [dialog, open] = useState<"settings" | "models">();
  const [busy, wait] = useState(false);
  const project = t.mode === "project";
  const current = spec(p, t.model);
  const options = p.settings?.[current.id] ?? {};
  const [kind, pick] = useState(current.kind);
  const models = catalog(p);
  const study = p.study || t.study || "off";
  const update = useChat((s) => s.update);
  useEffect(() => {
    const media = current.kind === "text" ? undefined : current.kind;
    if (t.media !== media)
      update(t.id, (v) => ({
        ...v,
        media,
        mediaSize: undefined,
        seconds: undefined,
      }));
  }, [current.kind, t.id, t.media, update]);
  async function apply(
    model = current.id,
    patch: Options = {},
    lesson = study,
  ) {
    if (disabled || busy) return;
    const settings = { ...p.settings?.[model], ...patch };
    wait(true);
    try {
      await claudeAPI()!.Select(
        p.id,
        t.id,
        model,
        settings,
        project ? "" : lesson,
      );
      const m = spec(p, model);
      const pendingMedia =
        m.kind === "text"
          ? undefined
          : await claudeAPI()!.Pending(p.id, t.id, model);
      updateClaude({
        ...p,
        selected: model,
        study: project ? p.study : lesson,
        settings: { ...p.settings, [model]: settings },
      });
      update(t.id, (v) => ({
        ...v,
        model,
        study: lesson,
        pendingMedia,
        media: m.kind === "text" ? undefined : m.kind,
        ...(v.model !== model
          ? { mediaSize: undefined, seconds: undefined }
          : {}),
      }));
      if (dialog === "models") open(undefined);
      warn("");
    } catch (e) {
      warn(codexError(e));
    } finally {
      wait(false);
    }
  }
  const hasOptions = !!(
    current.fast ||
    current.length ||
    current.temperature ||
    current.efforts?.length ||
    current.sizes?.length ||
    current.seconds?.length
  );
  return (
    <div className="options chat-settings api-controls">
      <button
        className="picker claude-model"
        type="button"
        title={current.id}
        disabled={busy || disabled}
        onClick={() => {
          pick(current.kind);
          open("models");
        }}
      >
        <Cpu />
        <span className="truncate">{modelLabel(current.id)}</span>
      </button>
      {hasOptions && !project && (
        <button
          type="button"
          className="picker"
          disabled={busy || disabled}
          aria-label={tr("Параметры модели")}
          title={tr("Параметры модели")}
          onClick={() => open("settings")}
        >
          <SlidersHorizontal />
          <span className="truncate">
            {current.kind === "text"
              ? tr("Параметры")
              : tr(modes[current.kind])}
          </span>
        </button>
      )}
      {!project && current.kind === "text" && (
        <Picker
          icon={GraduationCap}
          label={tr("Обучение")}
          value={study}
          disabled={busy || disabled}
          onChange={(lesson) => void apply(current.id, {}, lesson)}
          options={[
            ["off", "Без обучения"],
            ["socratic", "Сократовский диалог"],
            ["recall", "Активное вспоминание"],
            ["explain", "Метод Фейнмана"],
            ["practice", "Практика по шагам"],
          ].map(([value, label]) => ({ value, label: tr(label) }))}
        />
      )}
      <Dialog.Root
        open={!!dialog}
        onOpenChange={(v) => {
          if (!v) open(undefined);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="scrim fixed inset-0" />
          <Dialog.Content
            className="modal provider-panel"
            aria-describedby={undefined}
          >
            <Dialog.Title className="text-xl font-semibold">
              {dialog === "models" ? tr("Модель") : tr("Параметры модели")}
            </Dialog.Title>
            <Dialog.Close
              className="icon absolute top-4 right-4"
              aria-label={tr("Закрыть")}
            >
              <X />
            </Dialog.Close>
            <fieldset disabled={disabled || busy}>
              {dialog === "models" ? (
                <>
                  {!project && (
                    <div className="model-kinds">
                      {(["text", "image", "video"] as const)
                        .filter((k) => models.some((m) => m.kind === k))
                        .map((k) => (
                          <button
                            type="button"
                            key={k}
                            aria-pressed={kind === k}
                            onClick={() => pick(k)}
                          >
                            {tr(modes[k])}
                          </button>
                        ))}
                    </div>
                  )}
                  <ModelList
                    models={models.filter((m) =>
                      project ? m.tools && m.kind === "text" : m.kind === kind,
                    )}
                    current={current.id}
                    rates={p.rates}
                    choose={(id) => void apply(id)}
                  />
                </>
              ) : (
                <>
                  <b>{current.id}</b>
                  {!!current.efforts?.length && (
                    <label>
                      {tr("Уровень рассуждения")}
                      <select
                        value={options.effort || ""}
                        onChange={(e) =>
                          void apply(current.id, { effort: e.target.value })
                        }
                      >
                        <option value="">{tr("По умолчанию")}</option>
                        {current.efforts.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {current.fast && (
                    <label>
                      {tr("Скорость")}
                      <select
                        value={options.fast ? "fast" : "standard"}
                        onChange={(e) =>
                          void apply(current.id, {
                            fast: e.target.value === "fast",
                          })
                        }
                      >
                        <option value="standard">{tr("Стандартная")}</option>
                        <option value="fast">
                          {tr("Быстрая")}{" "}
                          {current.fastFactor ? "×" + current.fastFactor : ""}
                        </option>
                      </select>
                    </label>
                  )}
                  {current.length && (
                    <label>
                      {tr("Длина ответа")}
                      <select
                        value={options.max ?? 0}
                        onChange={(e) =>
                          void apply(current.id, { max: +e.target.value })
                        }
                      >
                        <option value={0}>{tr("По умолчанию")}</option>
                        {[512, 2048, 4096, 8192].map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {current.temperature && (
                    <label>
                      {tr("Температура")}
                      <select
                        value={options.temperature ?? ""}
                        onChange={(e) =>
                          void apply(current.id, {
                            temperature:
                              e.target.value === "" ? null : +e.target.value,
                          })
                        }
                      >
                        <option value="">{tr("По умолчанию")}</option>
                        {Array.from({ length: 11 }, (_, i) => (
                          <option key={i}>{i / 10}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!!current.sizes?.length && (
                    <label>
                      {tr("Размер")}
                      <select
                        value={t.mediaSize || ""}
                        onChange={(e) =>
                          update(t.id, (v) => ({
                            ...v,
                            mediaSize: e.target.value,
                          }))
                        }
                      >
                        <option value="">{tr("По умолчанию")}</option>
                        {current.sizes.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!!current.seconds?.length && (
                    <label>
                      {tr("Длительность, с")}
                      <select
                        value={t.seconds || ""}
                        onChange={(e) =>
                          update(t.id, (v) => ({
                            ...v,
                            seconds: e.target.value,
                          }))
                        }
                      >
                        <option value="">{tr("По умолчанию")}</option>
                        {current.seconds.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </>
              )}
            </fieldset>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
export function ApiProject({
  t,
  warn,
}: {
  t: Thread;
  warn: (s: string) => void;
}) {
  const api = claudeAPI()!;
  const update = useChat((s) => s.update);
  const owner = t.profileId;
  return (
    <>
      {t.approval && (
        <section className="permission api-approval">
          <strong>{t.approval.label}</strong>
          <pre>{t.approval.reason}</pre>
          <p>
            {tr(
              "Результат получит поставщик API. Команды выполняются с вашими правами.",
            )}
          </p>
          <div className="options">
            {[false, true].map((ok) => (
              <button
                type="button"
                key={String(ok)}
                onClick={() =>
                  void api
                    .Decide(owner, t.task!.id, t.approval!.token, ok)
                    .catch((e) => warn(codexError(e)))
                }
              >
                {ok ? tr("Разрешить") : tr("Отклонить")}
              </button>
            ))}
          </div>
        </section>
      )}
      <button
        type="button"
        className="row"
        title={t.folder}
        disabled={!!t.conversationId || t.task?.status === "running"}
        onClick={() =>
          void api
            .Folder(owner, t.id)
            .then((folder) => {
              if (folder) update(t.id, (v) => ({ ...v, folder }));
            })
            .catch((e) => warn(codexError(e)))
        }
      >
        <FolderOpen />
        <span className="truncate">{t.folder || tr("Выбрать папку")}</span>
      </button>
    </>
  );
}
