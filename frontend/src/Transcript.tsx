import { tr, useLanguage, locale } from "./i18n";
import { useWindowVisible } from "./visibility";
import { useDisplay, withoutEmoji } from "./display";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CopyMessage } from "./CopyMessage";
import { DocumentButton } from "./DocumentViewer";
import { ChangeList } from "./Action";
import { Activity } from "./Activity";
import { CheckCheck, ChevronDown, Terminal, TimerReset } from "lucide-react";
import { Generation } from "./Generation";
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
  if (!/[#*~_\[<>|\n\x60]/.test(text) && !/screenshots[\\/]/i.test(text))
    return plain;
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
    const segments = new Intl.Segmenter(locale(), { granularity: "grapheme" });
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

export const Bubble = memo(function Bubble({
  message,
  profile,
  folder,
  streaming,
  activity,
  approval,
}: {
  message: Message;
  profile: string;
  folder?: string;
  streaming?: boolean;
  activity?: Thread["activity"];
  approval?: boolean;
}) {
  const hide = useDisplay((s) => s.hideEmoji);
  useLanguage();
  const [actionsOpen, setActionsOpen] = useState(false);
  const commands = useMemo(
    () => message.actions?.filter((a) => a.startsWith("Команда · ")),
    [message.actions],
  );
  if (message.role === "user") {
    const count = message.acceptedAdditions;
    const text = hide ? withoutEmoji(message.text) : message.text;
    return (
      <div data-message={message.id}>
        <div className="user">
          <Attachments images={message.images} files={message.attachments} />
          {text && <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>}
        </div>
        {(text || count) && (
          <div className="message-meta caption">
            {count && (
              <span className="addition-receipt" role="status">
                <CheckCheck aria-hidden size={16} />
                {count === 1
                  ? tr("Дополнение принято")
                  : tr("Все дополнения приняты ·") + " " + count}
              </span>
            )}
            {text && (
              <CopyMessage text={text} label={tr("Копировать сообщение")} />
            )}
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
        {message.generated?.map((image) => (
          <Generation key={image.id} image={image} />
        ))}
        {message.documents?.map((doc) => (
          <DocumentButton key={doc.id} owner={profile} file={doc} />
        ))}
        {!!commands?.length ? (
          <details
            className="actions"
            onToggle={(event) => setActionsOpen(event.currentTarget.open)}
          >
            <summary>
              {activity && <Activity {...activity} approval={!!approval} />}
              <span className="action-count">
                <Terminal aria-hidden />
                {tr("Команды")}
                {commands.length > 1 ? " (" + commands.length + ")" : ""}
                <ChevronDown aria-hidden />
              </span>
            </summary>
            {actionsOpen &&
              commands.map((a, i) => (
                <pre
                  key={i}
                  className="max-h-72 overflow-auto whitespace-pre-wrap"
                >
                  {a.replace(/^Команда ·/, tr("Команда ·"))}
                </pre>
              ))}
          </details>
        ) : activity ? (
          <Activity {...activity} approval={!!approval} />
        ) : null}
        {(!!message.diff || !!message.actions?.length) && (
          <ChangeList
            diff={message.diff}
            actions={message.actions}
            folder={folder}
          />
        )}
        {message.limitError && (
          <div className="limit-error" role="alert">
            <TimerReset aria-hidden />
            <strong>{message.limitError}</strong>
          </div>
        )}
        {!streaming && (message.text || message.duration) && (
          <div className="message-meta caption">
            {message.text && (
              <CopyMessage text={message.text} label={tr("Копировать ответ")} />
            )}
            {message.duration && (
              <span>
                {tr("Время выполнения ·")}{" "}
                {Math.floor(message.duration / 60) || ""}
                {message.duration >= 60 ? " " + tr("мин") + " " : ""}
                {message.duration % 60} {tr("сек")}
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
  lastUserId?: string,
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
  const previous = useRef<
    { id: number; first?: string; user?: string } | undefined
  >(undefined);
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
    previous.current = { id, first: messages[0]?.id, user: lastUserId };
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
    // Новая отправка возвращает вниз один раз. Фрагменты ответа не мешают чтению.
    if (old?.id === id && lastUserId && old.user !== lastUserId)
      positions.current.delete(id);
    if (!positions.current.has(id)) follow(el);
  }, [messages, id, browsing, lastUserId]);
  return {
    viewport,
    away,
    jump: () => {
      positions.current.delete(id);
      if (viewport.current) follow(viewport.current);
    },
  };
}
