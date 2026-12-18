import { tr } from "./i18n";
import * as Dialog from "@radix-ui/react-dialog";

import { useState } from "react";
import { projectSelected, send, useChat, type Thread } from "./store";
import { codexError, stream } from "./stream";
import {
  Check,
  ChevronDown,
  FolderOpen,
  PackagePlus,
  Play,
  ShieldCheck,
  ShieldAlert,
  Puzzle,
  X,
} from "lucide-react";

function projectLocation(path: string, profileId: string, compact = false) {
  const parts = path.split(/[\\/]/);
  const profile = parts.findIndex(
    (part, i) => parts[i - 1] === "projects" && part === profileId,
  );
  if (profile >= 0)
    return [tr("Папка профиля"), ...parts.slice(profile + 1)].join(" / ");
  if (!compact) return path;
  const parent = parts.at(-2);
  return [parent === "Desktop" ? tr("Рабочий стол") : parent, parts.at(-1)]
    .filter(Boolean)
    .join(" / ");
}

export function ProjectTools({
  profileName,
  openSite,
  thread,
  disabled,
  lock,
}: {
  profileName: string;
  openSite: (url: string) => void;
  thread: Thread;
  disabled: boolean;
  lock: (value: boolean) => void;
}) {
  const accounts = window.go!.codex!.Accounts!;
  const { profileId, approval, id, task, detected } = thread;
  const [query, search] = useState("");
  const visibleSkills = (thread.skills ?? []).filter((s) =>
    s.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const [error, warn] = useState("");
  const [loading, set] = useState(false);
  const { update, createThread, access, setAccess } = useChat();
  async function changeAccess(enabled: boolean) {
    if (disabled || loading) return;
    lock(true);
    set(true);
    warn("");
    try {
      await accounts.SetFullAccess(profileId, enabled);
      setAccess(profileId, enabled);
    } catch {
      warn(tr("Не удалось сохранить режим доступа. Выбор остался прежним."));
    } finally {
      lock(false);
      set(false);
    }
  }
  async function run(action: string) {
    if (disabled || loading || !accounts.Project) return;
    lock(true);
    set(true);
    warn("");
    try {
      const info = await accounts.Project(profileId, action);
      if (info.changed) createThread("replaceProject");
      const target = info.changed ? useChat.getState().active : id;
      update(target, (t) => ({
        ...t,
        folder: info.folder,
        defaultFolder: info.defaultFolder,
        skills: info.skills,
        skill: info.skills.includes(t.skill ?? "") ? t.skill : undefined,
      }));
    } catch (e) {
      warn(codexError(e));
    } finally {
      lock(false);
      set(false);
    }
  }
  async function selectDetected(path: string) {
    if (!detected || disabled || loading) return;
    lock(true);
    set(true);
    warn("");
    try {
      projectSelected(
        id,
        await accounts.SelectDetectedProject(profileId, detected.task, path),
      );
    } catch (e) {
      warn(codexError(e));
    } finally {
      lock(false);
      set(false);
    }
  }
  async function decide(allow: boolean) {
    if (!task || !approval || loading) return;
    set(true);
    try {
      await accounts.Decide(profileId, task.id, approval.token, allow);
    } catch (e) {
      warn(codexError(e));
    } finally {
      set(false);
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {approval && (
        <div className="permission" role="alert">
          <strong>{tr("Разрешить действие один раз?")}</strong>
          <div className="permission-text">
            <pre className="whitespace-pre-wrap wrap-anywhere">
              {approval.label}
            </pre>
            <p>{approval.reason}</p>
          </div>
          <div className="options">
            <button disabled={loading} onClick={() => void decide(false)}>
              {tr("Отклонить")}
            </button>
            <button disabled={loading} onClick={() => void decide(true)}>
              {tr("Разрешить один раз")}
            </button>
          </div>
        </div>
      )}
      {detected && (
        <div className="detected-project">
          <FolderOpen aria-hidden />
          <div role="status">
            {detected.error && <p role="alert">{tr(detected.error)}</p>}
            {detected.inProfile ? (
              <strong>
                {detected.pending
                  ? tr("Найден проект в папке профиля")
                  : tr("Проект подключён в папке профиля")}
              </strong>
            ) : detected.defaultFolder ? (
              <>
                <strong>{tr("Выберите созданный проект")}</strong>
                <div className="flex flex-wrap gap-1">
                  {detected.options?.map((path) => (
                    <button
                      key={path}
                      title={projectLocation(path, profileId)}
                      disabled={disabled || loading}
                      onClick={() => void selectDetected(path)}
                    >
                      {projectLocation(path, profileId, true)}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <strong>
                  {detected.pending
                    ? tr("Найден проект")
                    : tr("Подключён проект")}{" "}
                  {detected.folder.split(/[\\/]/).pop()}
                </strong>
                <div
                  className="caption truncate"
                  title={projectLocation(detected.folder, profileId)}
                >
                  {detected.pending
                    ? tr(
                        "Правки доступны в «Изменениях». Подключим после ответа.",
                      )
                    : projectLocation(detected.folder, profileId)}
                </div>
              </>
            )}
          </div>
          {!detected.pending && (
            <button
              disabled={disabled || loading}
              title={
                detected.inProfile
                  ? tr("Скрыть уведомление")
                  : tr("Вернуться в папку профиля, сохранив файлы")
              }
              onClick={() => void selectDetected("")}
            >
              {detected.inProfile
                ? tr("Скрыть")
                : detected.defaultFolder
                  ? tr("Пропустить")
                  : tr("Отменить")}
            </button>
          )}
        </div>
      )}
      {thread.preview?.error && <p role="alert">{thread.preview.error}</p>}
      {thread.preview?.url && (
        <button
          className="row project-preview"
          onClick={() => openSite(thread.preview!.url!)}
        >
          {tr("Открыть сайт ·")} {thread.preview.url}
        </button>
      )}
      {thread.mode === "project" && (
        <fieldset
          className="project-tools"
          aria-label={tr("Инструменты проекта")}
          disabled={disabled || loading}
        >
          {access[profileId] ? (
            <button
              className="access"
              aria-pressed="true"
              title={tr("Вернуть подтверждения для этого профиля")}
              onClick={() => void changeAccess(false)}
            >
              <ShieldAlert aria-hidden />
              {tr("Полный доступ")}
            </button>
          ) : (
            <Dialog.Root>
              <Dialog.Trigger
                className="access"
                title={tr("Настроить доступ Nexora Code")}
              >
                <ShieldCheck aria-hidden />
                {tr("С подтверждением")}
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="scrim fixed inset-0" />
                <Dialog.Content className="modal access-confirm">
                  <Dialog.Title className="flex items-center gap-3 text-xl font-semibold">
                    <ShieldAlert aria-hidden />
                    {tr("Дать полный доступ к ПК?")}
                  </Dialog.Title>
                  <Dialog.Description className="my-4">
                    {tr("В профиле")} <strong>«{profileName}»</strong>{" "}
                    {tr(
                      "Nexora Code сможет без подтверждения выполнять команды, обращаться к сети, менять и удалять файлы даже за пределами проекта.",
                    )}
                    <span>
                      {tr(
                        "Выбор действует во всех проектах этого профиля и сохранится после перезапуска. Нажмите «Полный доступ», чтобы вернуть подтверждения.",
                      )}
                    </span>
                  </Dialog.Description>
                  <div className="options">
                    <Dialog.Close>{tr("Отмена")}</Dialog.Close>
                    <Dialog.Close
                      disabled={disabled || loading}
                      onClick={() => void changeAccess(true)}
                    >
                      {tr("Дать полный доступ")}
                    </Dialog.Close>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
          )}
          <button
            title={
              thread.folder
                ? projectLocation(thread.folder, profileId) +
                  (" " + tr("· Выбрать другую папку"))
                : tr("Выбрать папку проекта")
            }
            className="project-folder"
            onClick={() => void run("choose")}
          >
            <FolderOpen aria-hidden />
            <span className="truncate">
              {thread.defaultFolder
                ? tr("Папка профиля")
                : thread.folder?.split(/[\\/]/).pop() || tr("Выбрать папку")}
            </span>
          </button>

          <Dialog.Root
            onOpenChange={(open) => {
              if (open) {
                search("");
                void run("list");
              }
            }}
          >
            <Dialog.Trigger
              className="project-skills"
              title={thread.skill || tr("Навыки")}
            >
              <Puzzle aria-hidden />
              <span className="truncate">{thread.skill || tr("Навыки")}</span>
              <ChevronDown aria-hidden />
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="scrim fixed inset-0" />
              <Dialog.Content className="modal">
                <Dialog.Title className="text-xl font-semibold">
                  {tr("Навыки проекта")}
                </Dialog.Title>
                <Dialog.Description className="caption mt-1 mb-4">
                  {loading
                    ? tr("Загрузка…")
                    : error ||
                      (thread.skills?.length
                        ? tr("Выберите навык для работы в проекте.")
                        : tr("Нет доступных навыков"))}
                </Dialog.Description>
                {!loading && !!thread.skills?.length && (
                  <>
                    <input
                      className="skill-search"
                      type="search"
                      aria-label={tr("Поиск навыков")}
                      placeholder={
                        tr("Поиск навыков ·") + " " + thread.skills.length
                      }
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                    <div className="skill-list" key={query}>
                      {!visibleSkills.length && (
                        <p className="caption p-2">{tr("Ничего не найдено")}</p>
                      )}
                      {(query.trim()
                        ? visibleSkills
                        : ["", ...visibleSkills]
                      ).map((skill) => (
                        <Dialog.Close
                          key={skill}
                          className="row"
                          aria-pressed={skill === (thread.skill ?? "")}
                          onClick={() => update(id, (t) => ({ ...t, skill }))}
                        >
                          <span className="truncate">
                            {skill || tr("Без навыка")}
                          </span>
                          {skill === (thread.skill ?? "") && (
                            <Check className="ml-auto" />
                          )}
                        </Dialog.Close>
                      ))}
                    </div>
                  </>
                )}
                <button
                  className="row mt-2 text-[var(--accent)]"
                  disabled={disabled || loading}
                  onClick={() => void run("install")}
                >
                  <PackagePlus />
                  {tr("Установить локальный навык")}
                </button>
                <Dialog.Close
                  className="icon absolute top-4 right-4"
                  aria-label={tr("Закрыть")}
                >
                  <X />
                </Dialog.Close>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <button
            className="project-launch"
            title={tr("Запустить проект через Nexora Code")}
            onClick={() => void send(id, stream, { launch: true })}
          >
            <Play aria-hidden />
            {thread.preview?.launching
              ? tr("Запускается…")
              : tr("Запустить проект")}
          </button>
        </fieldset>
      )}
    </>
  );
}
