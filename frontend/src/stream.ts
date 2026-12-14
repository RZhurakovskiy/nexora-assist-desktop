import type { ChatError } from "./shared/contracts";

type Request = { threadId: number; taskId: string; text: string };
type Result =
  { kind: "completed" | "cancelled" } | { kind: "failed"; error: ChatError };
type StreamEvent = Pick<Request, "threadId" | "taskId"> & { seq: number } & (
    Result | { kind: "delta"; text: string }
  );
export type Source = (
  request: Request,
  append: (text: string) => void,
  signal: AbortSignal,
) => Promise<Result>;

type Bridge = {
  Start(request: Request): Promise<void>;
  Cancel(threadId: number, taskId: string): Promise<void>;
};

declare global {
  interface Window {
    go?: {
      profiles?: { Startup: { Active(): Promise<string> } };
      browser?: { Service: import("./browser/Browser").BrowserBridge };
      chat: { Service: Bridge };
    };
    runtime?: {
      EventsOn(name: string, receive: (event: StreamEvent) => void): () => void;
    };
  }
}

const lost: Result = {
  kind: "failed",
  error: {
    code: "disconnected",
    message: "Соединение прервано. Отправьте сообщение ещё раз.",
  },
};

export const stream: Source = async (request, append, signal) => {
  const service = window.go?.chat.Service;
  const runtime = window.runtime;
  if (!service || !runtime) {
    append(
      "Браузерный просмотр. Для связи с Go запустите wails dev.\n\n" +
        request.text,
    );
    return { kind: "completed" };
  }
  const { threadId, taskId } = request;
  return new Promise<Result>((resolve, reject) => {
    let next = 1;
    let finished = false;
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
      void service.Cancel(threadId, taskId).catch(() => finish(lost));
    };
    function disconnect() {
      finish(lost);
      cancel();
    }
    function resetTimeout() {
      clearTimeout(timer);
      timer = setTimeout(disconnect, 10000);
    }
    const unsubscribe = runtime.EventsOn("chat:stream", (event) => {
      if (
        finished ||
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
      if (event.kind !== "delta") {
        finish(event);
        return;
      }
      resetTimeout();
      if (!signal.aborted) append(event.text);
    });
    resetTimeout();
    // Отмена во время запуска должна дойти до уже созданной задачи Go.
    service
      .Start(request)
      .then(() => {
        if (finished) return;
        if (signal.aborted) cancel();
        else signal.addEventListener("abort", cancel, { once: true });
      })
      .catch((error: unknown) => {
        if (finished) return;
        close();
        reject(error);
      });
  });
};
