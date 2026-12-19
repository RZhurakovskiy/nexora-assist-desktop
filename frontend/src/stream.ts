import { tr, replyChoice } from "./i18n";
import { claudeAPI, isClaude, type ClaudeAPI } from "./claude";
import type {
  Attachment,
  ChatError,
  DocumentRef,
  Message,
} from "./shared/contracts";

export type Request = {
  replyLanguage?: string;
  generateImage?: boolean;
  media?: string;
  mediaSize?: string;
  seconds?: string;
  resume?: string;
  fullAccess?: boolean;
  skill?: string;
  project?: boolean;
  model?: string;
  effort?: string;
  images?: string[];
  attachments?: Attachment[];
  threadId: number;
  taskId: string;
  text: string;
  profileId?: string;
};
export type RateWindow = {
  usedPercent: number | null;
  windowDurationMins?: number;
  resetsAt?: number;
};
export type Limits = { primary?: RateWindow; secondary?: RateWindow };
export type Connection = {
  pendingMedia?: string;
  profileName?: string;
  fullAccess?: boolean;
  folder?: string;
  defaultFolder?: boolean;
  project?: boolean;
  study?: string;
  effort?: string;
  local?: number;
  models?: {
    model: string;
    supportedReasoningEfforts?: { reasoningEffort: string }[];
  }[];
  profileId: string;
  conversationId: string;
  messages: Message[];
  nextCursor: string;
  model: string;
  limits?: Limits;
};
type Result =
  | { kind: "completed" | "cancelled"; pendingMedia?: string }
  | { kind: "failed"; error: ChatError; pendingMedia?: string };
type StreamEvent = Pick<Request, "threadId" | "taskId" | "profileId"> & {
  seq: number;
  conversationId?: string;
  turnId?: string;
} & (
    | Result
    | { kind: "limits"; limits: Limits }
    | { kind: "replace"; text?: string }
    | {
        kind:
          | "generation"
          | "delta"
          | "action"
          | "document"
          | "approval"
          | "question"
          | "input"
          | "inputClosed"
          | "activity"
          | "diff"
          | "project";
        text: string;
      }
  );
export type Source = (
  request: Request,
  append: (
    text: string,
    replace?: boolean,
    action?:
      | boolean
      | "generation"
      | "activity"
      | "document"
      | "diff"
      | "project"
      | "question"
      | "input"
      | "inputClosed",
    approval?: boolean,
  ) => void,
  signal: AbortSignal,
  onConversation?: (id: string) => void,
) => Promise<Result>;

export type ProjectSelection = {
  task: string;
  folder: string;
  options: string[] | null;
  defaultFolder: boolean;
  inProfile?: boolean;
  pending: boolean;
  error?: string;
};
export type Profile = { id: string; name: string };
export type HistoryEntry = {
  id: string;
  preview: string;
  updatedAt?: number;
  project?: boolean;
  projectName?: string;
  otherProject?: boolean;
};
type Live = {
  Connect(local: number, login: boolean): Promise<Connection>;
  BrowseHistory?(
    profile: string,
    archive: boolean,
    cursor: string,
  ): Promise<{
    sources: { id: string; name: string }[];
    threads: HistoryEntry[];
    next: string;
  }>;
  ReadHistory?(
    profile: string,
    id: string,
    cursor: string,
    local: number,
  ): Promise<Connection>;
  ChangeHistory?(
    profile: string,
    id: string,
    action: string,
    confirmed: boolean,
  ): Promise<number[]>;
  Screenshot?(path: string): Promise<string>;
  Steer?(
    task: string,
    text: string,
    images: string[],
    files: Attachment[],
  ): Promise<void>;
  AnswerQuestions?(
    task: string,
    token: string,
    answers: string[][],
  ): Promise<void>;
  Logout?(): Promise<void>;
  Older?(local: number, cursor: string): Promise<Connection>;
  Start(request: Request): Promise<void>;
  Cancel(taskId: string): Promise<void>;
};
export function forProfile(owner: string): Live | undefined {
  if (isClaude(owner)) {
    const api = claudeAPI();
    if (!api) return;
    return {
      Logout: () => api.Logout(owner, true),
      Connect: (local) => api.Read(owner, "", local),
      Start: (req) => api.Start(owner, req),
      Cancel: (task) => api.Cancel(owner, task),
      BrowseHistory: (_, archive) => api.Browse(owner, archive),
      ReadHistory: (_, id, _cursor, local) => api.Read(owner, id, local),
      ChangeHistory: (_, id, action, confirmed) =>
        api.Change(owner, id, 0, action, confirmed),
    };
  }
  const codex = window.go?.codex;
  const a = codex?.Accounts;
  if (!a) return codex?.Bridge;
  return {
    Connect: (...args) => a.Connect(owner, ...args),
    Logout: () => a.Logout(owner),
    Start: (req) => a.Start(owner, req),
    Cancel: (task) => a.Cancel(owner, task),
    Steer: (...args) => a.Steer(owner, ...args),
    AnswerQuestions: (...args) => a.AnswerQuestions(owner, ...args),
    Older: (...args) => a.Older(owner, ...args),
    Screenshot: (name) => a.Screenshot(owner, name),
    BrowseHistory: (...args) => a.BrowseHistory(owner, ...args),
    ReadHistory: (...args) => a.ReadHistory(owner, ...args),
    ChangeHistory: (...args) => a.ChangeHistory(owner, ...args),
  };
}
declare global {
  interface Window {
    go?: {
      updates?: { Service: import("./Updates").UpdateApi };
      claude?: { Service: ClaudeAPI };
      main?: {
        ChatFiles: { Save(format: string, data: string): Promise<boolean> };
      };
      codex?: {
        Bridge?: Live;
        Accounts?: {
          Integrations?: import("./Integrations").IntegrationAPI;
          PickDocument(owner: string): Promise<DocumentRef | null>;
          ReadDocument(owner: string, id: string): Promise<string>;
          OpenDocumentWith(owner: string, id: string): Promise<void>;
          SelectDetectedProject(
            owner: string,
            task: string,
            path: string,
          ): Promise<ProjectSelection>;
          ProjectChanges(
            owner: string,
          ): Promise<import("./review/patch").ReviewFile[]>;
          UndoChange(
            owner: string,
            version: string,
            hunk: number,
            confirmed: boolean,
          ): Promise<void>;
          ChangeOpenThread(
            owner: string,
            id: number,
            action: "archive" | "delete",
            confirmed: boolean,
          ): Promise<number[]>;
          Project(
            owner: string,
            action: string,
          ): Promise<{
            folder: string;
            defaultFolder?: boolean;
            skills: string[];
            changed: boolean;
          }>;
          Decide(
            owner: string,
            task: string,
            token: string,
            allow: boolean,
          ): Promise<void>;
          Mode(
            owner: string,
            id: number,
            project: boolean,
          ): Promise<Connection>;
          Preferences(
            owner: string,
            model: string,
            effort: string,
            study: string,
          ): Promise<void>;
          RenameProfile(owner: string, name: string): Promise<void>;
          SetFullAccess(owner: string, enabled: boolean): Promise<void>;
          Limits(owner: string): Promise<Limits>;
          List(): Promise<Profile[]>;
          AddProfile(local: number): Promise<Connection>;
          CancelAddProfile(): Promise<void>;
        } & {
          [K in keyof Required<Live>]: (
            owner: string,
            ...args: Parameters<Required<Live>[K]>
          ) => ReturnType<Required<Live>[K]>;
        };
      };
      profiles?: {
        Startup: {
          SetLanguage?(code: string): Promise<void>;
          CountryEnabled(): Promise<boolean>;
          SetCountry(enabled: boolean): Promise<void>;
          Country(): Promise<string>;
          TestSpeed(): Promise<number>;
          NotificationsEnabled(): Promise<boolean>;
          SetNotifications(enabled: boolean): Promise<void>;
          Notes(): Promise<string[]>;
          SaveNotes(notes: string[]): Promise<void>;
          Active(): Promise<string>;
          Appearance(): Promise<{
            theme: string;
            font: string;
            hideEmoji?: boolean;
          }>;
        };
      };
      browser?: { Service: import("./browser/Browser").BrowserBridge };
    };
    runtime?: {
      BrowserOpenURL?(url: string): void;
      WindowMinimise?(): void;
      WindowToggleMaximise?(): void;
      WindowIsMaximised?(): Promise<boolean>;
      Quit?(): void;
      ClipboardSetText?(text: string): Promise<boolean>;
      EventsOn(name: string, receive: (event: StreamEvent) => void): () => void;
    };
  }
}

export function codexError(
  error: unknown,
  cancellationMessage = tr("Операция отменена."),
) {
  const reason = error instanceof Error ? error.message : error;
  if (reason === "context canceled") return cancellationMessage;
  if (reason === "context deadline exceeded")
    return tr("Codex не ответил вовремя.");
  return typeof reason === "string" ? tr(reason) : tr("Codex недоступен.");
}

const lost = (): Result => ({
  kind: "failed",
  error: {
    code: "disconnected",
    message: tr(
      "Соединение прервано. Проверьте историю перед повторной отправкой.",
    ),
  },
});

export const stream: Source = async (
  request,
  append,
  signal,
  onConversation,
) => {
  if (!request.profileId) return lost();
  const service = forProfile(request.profileId);
  const runtime = window.runtime;
  if (!service || !runtime) return lost();
  const { threadId, taskId } = request;
  return new Promise<Result>((resolve) => {
    let next = 1;
    let conversationId: string | undefined, turnId: string | undefined;
    let finished = false;
    let waiting = false;
    const generating = new Set<string>();
    let timer: ReturnType<typeof setTimeout>;
    function close() {
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      unsubscribe();
    }
    function finish(result: Result) {
      if (finished) return;
      close();
      resolve(result);
    }
    const cancel = () => {
      waiting = false;
      resetTimeout();
      void service.Cancel(taskId).catch(() => finish(lost()));
    };
    function disconnect() {
      finish(lost());
      cancel();
    }
    function resetTimeout() {
      clearTimeout(timer);
      if (!waiting && !finished)
        timer = setTimeout(
          disconnect,
          generating.size && !signal.aborted ? 600000 : 180000,
        );
    }
    const unsubscribe = runtime.EventsOn("chat:stream", (event) => {
      if (
        finished ||
        event.profileId !== request.profileId ||
        (conversationId && conversationId !== event.conversationId) ||
        (turnId && turnId !== event.turnId) ||
        event.threadId !== threadId ||
        event.taskId !== taskId ||
        event.seq < next
      )
        return;
      if (event.seq !== next) {
        disconnect();
        return;
      }
      next++;
      if (!conversationId && event.conversationId) {
        conversationId = event.conversationId;
        onConversation?.(conversationId);
      }
      turnId ??= event.turnId;
      if (
        event.kind === "failed" ||
        event.kind === "cancelled" ||
        event.kind === "completed"
      ) {
        finish(
          request.media ? { ...event, pendingMedia: event.turnId } : event,
        );
        return;
      }
      if (event.kind === "approval" && isClaude(request.profileId ?? ""))
        waiting = !!event.text;
      if (event.kind === "input" && !signal.aborted) waiting = true;
      if (event.kind === "inputClosed") waiting = false;
      if (event.kind === "generation" && !signal.aborted) {
        const image = JSON.parse(event.text);
        if (image.status === "running") generating.add(image.id);
        else generating.delete(image.id);
        append(event.text, false, "generation");
      }
      resetTimeout();
      if (
        !signal.aborted &&
        (event.kind === "question" ||
          event.kind === "input" ||
          event.kind === "inputClosed")
      )
        append(event.text, false, event.kind);
      if (!signal.aborted && event.kind === "approval")
        append(event.text, false, false, true);
      if (!signal.aborted && event.kind === "action")
        append(event.text, false, true);
      if (!signal.aborted && event.kind === "document")
        append(event.text, false, "document");
      if (event.kind === "project") append(event.text, false, "project");
      if (!signal.aborted && event.kind === "diff")
        append(event.text, false, "diff");
      if (!signal.aborted && event.kind === "activity")
        append(event.text, false, "activity");
      if (
        !signal.aborted &&
        (event.kind === "delta" || event.kind === "replace")
      )
        append(event.text ?? "", event.kind === "replace");
    });
    resetTimeout();
    // Отмена во время запуска должна дойти до уже созданной задачи Go.
    service
      .Start(
        replyChoice === "auto"
          ? request
          : { ...request, replyLanguage: replyChoice },
      )
      .then(() => {
        if (finished) return;
        if (signal.aborted) cancel();
        else signal.addEventListener("abort", cancel, { once: true });
      })
      .catch((error: unknown) => {
        if (finished) return;
        finish({
          kind: "failed",
          error: { code: "unavailable", message: codexError(error) },
        });
      });
  });
};
