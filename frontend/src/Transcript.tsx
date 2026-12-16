import { useWindowVisible } from "./visibility";
import { useDisplay, withoutEmoji } from "./display";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Action } from "./Action";
import { Activity } from "./Activity";
import {
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  ListChecks,
  Terminal,
} from "lucide-react";
import { Attachments } from "./Images";
import type { Thread } from "./store";
import type { Message } from "./shared/contracts";
import { lazy, Suspense } from "react";
const RichText = lazy(async () => ({
  default: (await import("./Markdown")).RichText,
}));
import ribbon from "./ribbon.svg";

const Body = memo(function Body({
  text,
  profile,
  streaming = false,
}: {
  text: string;
  profile: string;
  streaming?: boolean;
}) {
  const hide = useDisplay((s) => s.hideEmoji);
  if (!text && streaming) return null;
  const plain = (
    <p className="whitespace-pre-wrap wrap-anywhere">
      {hide ? withoutEmoji(text) : text}
    </p>
  );
  if (!/[#*~_\[<>|\n\x60]/.test(text)) return plain;
  return (
    <Suspense fallback={plain}>
      <RichText profile={profile} text={text} streaming={streaming} />
    </Suspense>
  );
});

// Ограничиваем задержку показа, сохраняя полный ответ в хранилище.
function LiveBody({
  text,
  profile,
  streaming,
}: {
  text: string;
  profile: string;
  streaming: boolean;
}) {
  const shown = useWindowVisible();
  const [visible, show] = useState(text);
  const current = useRef(text);
  const target = useRef(text);
  const frame = useRef(0);
  useLayoutEffect(() => {
    target.current = text;
    if (
      !shown ||
      !text.startsWith(current.current) ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      show((current.current = text));
      return;
    }
    if (frame.current || current.current === text) return;
    const segments = new Intl.Segmenter("ru", { granularity: "grapheme" });
    let last = performance.now();
    function advance(now: number) {
      const full = target.current;
      const start = current.current.length;
      const remaining = full.length - start;
      const step = Math.ceil(
        Math.max(1, now - last) * Math.max(0.08, remaining / 85),
      );
      last = now;
      let end = Math.min(full.length, start + step);
      if (end < full.length) {
        const part = segments
          .segment(full.slice(start))
          .containing(end - start - 1);
        if (part) end = start + part.index + part.segment.length;
      }
      show((current.current = full.slice(0, end)));
      frame.current = end < full.length ? requestAnimationFrame(advance) : 0;
    }
    frame.current = requestAnimationFrame(advance);
  }, [text, shown]);
  useLayoutEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );
  return (
    <Body
      text={visible}
      profile={profile}
      streaming={streaming || visible !== text}
    />
  );
}

const ActionSummary = memo(function ActionSummary({
  actions,
}: {
  actions: string[];
}) {
  const commands = actions.filter((action) =>
    action.startsWith("Команда · "),
  ).length;
  const edits = actions.length - commands;
  const Icon = edits ? ListChecks : Terminal;
  const label = (name: string, count: number) =>
    count > 1 ? `${name} (${count})` : name;
  return (
    <span className="action-count">
      <Icon aria-hidden />
      {[
        edits && label("Правки файлов", edits),
        commands && label("Команды", commands),
      ]
        .filter(Boolean)
        .join(" · ")}
      <ChevronDown aria-hidden />
    </span>
  );
});

function CopyMessage({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(undefined), 2000);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      if (window.runtime?.ClipboardSetText) {
        const ok = await window.runtime.ClipboardSetText(text);
        setResult(ok ? "copied" : "failed");
      } else {
        await navigator.clipboard.writeText(text);
        setResult("copied");
      }
    } catch {
      setResult("failed");
    }
  }
  const title = result === "copied" ? "Скопировано" : label;
  return (
    <>
      <button
        type="button"
        className="icon message-copy"
        title={title}
        aria-label={title}
        onClick={copy}
      >
        {result === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
      </button>
      {result === "failed" && <span role="alert">Не удалось скопировать</span>}
    </>
  );
}

export const Bubble = memo(function Bubble({
  message,
  profile,
  streaming,
  activity,
  approval,
}: {
  message: Message;
  profile: string;
  streaming?: boolean;
  activity?: Thread["activity"];
  approval?: boolean;
}) {
  const hide = useDisplay((s) => s.hideEmoji);
  const [actionsOpen, setActionsOpen] = useState(false);
  if (message.role === "user") {
    const count = message.acceptedAdditions;
    const text = hide ? withoutEmoji(message.text) : message.text;
    return (
      <div data-message={message.id}>
        <div className="user">
          <Attachments images={message.images} />
          {text && <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>}
        </div>
        {(text || count) && (
          <div className="message-meta caption">
            {count && (
              <span className="addition-receipt" role="status">
                <CheckCheck aria-hidden size={16} />
                {count === 1
                  ? "Дополнение принято"
                  : "Все дополнения приняты · " + count}
              </span>
            )}
            {text && <CopyMessage text={text} label="Копировать сообщение" />}
          </div>
        )}
      </div>
    );
  }
  return (
    <div data-message={message.id} className="flex items-start gap-3">
      <img src={ribbon} alt="Nexora" className="avatar" />
      <Attachments images={message.images} />
      <div className="min-w-0 flex-1">
        {streaming !== undefined ? (
          <LiveBody
            text={message.text}
            profile={profile}
            streaming={streaming}
          />
        ) : (
          <Body text={message.text} profile={profile} />
        )}
        {!!message.actions?.length ? (
          <details
            className="actions"
            onToggle={(event) => setActionsOpen(event.currentTarget.open)}
          >
            <summary>
              {activity && <Activity {...activity} approval={!!approval} />}
              <ActionSummary actions={message.actions} />
            </summary>
            {actionsOpen &&
              message.actions.map((a, i) => (
                <Action key={i} text={a} initiallyOpen={i < 4} />
              ))}
          </details>
        ) : activity ? (
          <Activity {...activity} approval={!!approval} />
        ) : null}
        {!streaming && (message.text || message.duration) && (
          <div className="message-meta caption">
            {message.text && (
              <CopyMessage text={message.text} label="Копировать ответ" />
            )}
            {message.duration && (
              <span>
                Время выполнения · {Math.floor(message.duration / 60) || ""}
                {message.duration >= 60 ? " мин " : ""}
                {message.duration % 60} сек
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export function useReadingPosition(
  id: number,
  browsing: boolean,
  messages: Message[],
  threads: Thread[],
) {
  const viewport = useRef<HTMLElement>(null);
  const [away, setAway] = useState(false);
  const automatic = useRef<number | null>(null);
  function follow(el: HTMLElement) {
    el.scrollTop = el.scrollHeight;
    automatic.current = el.scrollTop;
    setAway(false);
  }
  const positions = useRef(
    new Map<number, { top: number; key?: string; offset?: number }>(),
  );
  useLayoutEffect(() => {
    if (!positions.current.size) return;
    const ids = new Set(
      threads.filter((t) => t.messages.length).map((t) => t.id),
    );
    for (const key of positions.current.keys())
      if (!ids.has(key)) positions.current.delete(key);
  }, [id, threads.length, messages.length === 0]);
  const previous = useRef<{ id: number; first?: string } | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const saved = positions.current.get(id);
    automatic.current = null;
    if (saved) el.scrollTop = saved.top;
    else follow(el);
    if (saved?.key) {
      const anchor = el.querySelector<HTMLElement>(
        '[data-message="' + CSS.escape(saved.key) + '"]',
      );
      if (anchor)
        el.scrollTop +=
          anchor.getBoundingClientRect().top - (saved.offset ?? 0);
    }
    function check() {
      if (el) setAway(el.scrollHeight - el.scrollTop - el.clientHeight >= 48);
    }
    check();
    const observer = new ResizeObserver(() => {
      if (!positions.current.has(id)) follow(el);
      else check();
    });
    observer.observe(el);
    if (el.lastElementChild) observer.observe(el.lastElementChild);
    function record() {
      if (!el) return;
      check();
      if (el.scrollTop === automatic.current) return;
      automatic.current = null;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 48)
        positions.current.delete(id);
      else {
        const box = el.getBoundingClientRect();
        const anchor = document
          .elementFromPoint(box.left + box.width / 2, box.top + 40)
          ?.closest<HTMLElement>("[data-message]");
        positions.current.set(id, {
          top: el.scrollTop,
          key: anchor?.dataset.message,
          offset: anchor?.getBoundingClientRect().top,
        });
      }
    }
    el.addEventListener("scroll", record);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", record);
    };
  }, [id, browsing, messages.length === 0]);
  useLayoutEffect(() => {
    const el = viewport.current;
    const old = previous.current;
    previous.current = { id, first: messages[0]?.id };
    if (!el) return;
    if (old?.id === id && old.first && old.first !== messages[0]?.id) {
      const anchor = el.querySelector<HTMLElement>(
        '[data-message="' + CSS.escape(old.first) + '"]',
      );
      if (anchor) {
        el.scrollTop +=
          anchor.getBoundingClientRect().top - el.getBoundingClientRect().top;
        return;
      }
    }
    if (!positions.current.has(id)) follow(el);
  }, [messages, id, browsing]);
  return {
    viewport,
    away,
    jump: () => {
      positions.current.delete(id);
      if (viewport.current) follow(viewport.current);
    },
  };
}
