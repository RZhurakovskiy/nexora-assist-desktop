import { Picker } from "./Picker";
import { stream } from "./stream";
import { send } from "./store";
import { useState } from "react";
import { useChat, type Thread } from "./store";
import { codexError } from "./stream";
import { FolderOpen, PackagePlus } from "lucide-react";
export function ProjectTools({
  openSite,
  thread,
  disabled,
  lock,
}: {
  openSite: (url: string) => void;
  thread: Thread;
  disabled: boolean;
  lock: (value: boolean) => void;
}) {
  const accounts = window.go!.codex!.Accounts!;
  const { profileId, approval, id, task } = thread;
  const [error, warn] = useState("");
  const [loading, set] = useState(false);
  const { threads, update, createThread } = useChat();
  async function run(action: string) {
    if (disabled || loading || !accounts.Project) return;
    lock(true);
    set(true);
    warn("");
    try {
      const info = await accounts.Project(profileId, action);
      if (info.changed) {
        for (const item of threads)
          if (item.profileId === profileId && item.mode === "project")
            update(item.id, (t) => ({ ...t, archived: true }));
        createThread();
      }
      const target = info.changed ? useChat.getState().active : id;
      update(target, (t) => ({
        ...t,
        folder: info.folder,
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
          <strong>Разрешить действие один раз?</strong>
          <pre className="whitespace-pre-wrap wrap-anywhere">
            {approval.label}
          </pre>
          <p>{approval.reason}</p>
          <div className="options">
            <button disabled={loading} onClick={() => void decide(false)}>
              Отклонить
            </button>
            <button disabled={loading} onClick={() => void decide(true)}>
              Разрешить один раз
            </button>
          </div>
        </div>
      )}
      {thread.preview?.error && <p role="alert">{thread.preview.error}</p>}
      {thread.preview?.url && (
        <button className="row" onClick={() => openSite(thread.preview!.url!)}>
          Открыть сайт · {thread.preview.url}
        </button>
      )}
      {thread.mode === "project" && (
        <fieldset className="options" disabled={disabled || loading}>
          <button
            title={thread.folder}
            className="flex items-center gap-2"
            onClick={() => void run("choose")}
          >
            <FolderOpen />
            <span className="truncate">
              {thread.folder?.split(/[\\/]/).pop() || "Выбрать папку"}
            </span>
          </button>
          <button onClick={() => void run("list")}>Навыки</button>
          <button
            title="Установить локальный навык"
            aria-label="Установить локальный навык"
            onClick={() => void run("install")}
          >
            <PackagePlus />
          </button>
          {!!thread.skills?.length && (
            <Picker
              label="Навык"
              icon={PackagePlus}
              disabled={disabled || loading}
              value={thread.skill ?? ""}
              onChange={(skill) => update(id, (t) => ({ ...t, skill }))}
              options={[
                { value: "", label: "Без навыка" },
                ...thread.skills.map((s) => ({ value: s, label: s })),
              ]}
            />
          )}
          {thread.skills?.length === 0 && (
            <span className="caption">Нет доступных навыков</span>
          )}
          <button onClick={() => void send(id, stream, true)}>
            {thread.preview?.launching
              ? "Проект запускается…"
              : "Запустить проект через Codex"}
          </button>
        </fieldset>
      )}
    </>
  );
}
