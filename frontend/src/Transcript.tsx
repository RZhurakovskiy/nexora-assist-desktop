import { memo, useLayoutEffect, useRef } from "react";
import type { Message } from "./shared/contracts";
import { lazy, Suspense } from "react";
const RichText = lazy(async () => ({
  default: (await import("./Markdown")).RichText,
}));
import ribbon from "./ribbon.svg";
export const Bubble = memo(function Bubble({
  message,
  profile,
}: {
  message: Message;
  profile: string;
}) {
  return (
    <div
      data-message={message.id}
      className={
        message.role === "assistant" ? "flex items-start gap-3" : "user"
      }
    >
      {message.role === "assistant" && (
        <img src={ribbon} alt="Nexora" className="avatar" />
      )}
      {message.images?.map((url, i) => (
        <img key={i} src={url} alt="Вложение" className="thumb" />
      ))}
      <div className="min-w-0 flex-1">
        {!!message.actions?.length && (
          <details>
            <summary>Действия ({message.actions.length})</summary>
            {message.actions.map((a, i) => (
              <pre
                className="max-h-72 overflow-auto whitespace-pre-wrap"
                key={i}
              >
                {a}
              </pre>
            ))}
          </details>
        )}
        {message.role === "assistant" &&
        /[#*~_\[<>|\n\x60]/.test(message.text) ? (
          <Suspense fallback={<p>{message.text}</p>}>
            <RichText profile={profile} text={message.text} />
          </Suspense>
        ) : (
          <p className="whitespace-pre-wrap wrap-anywhere">
            {message.text || "…"}
          </p>
        )}
      </div>
    </div>
  );
});

export function useReadingPosition(
  id: number,
  browsing: boolean,
  messages: Message[],
) {
  const viewport = useRef<HTMLElement>(null);
  const positions = useRef(
    new Map<number, { top: number; key?: string; offset?: number }>(),
  );
  const previous = useRef<{ id: number; first?: string } | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const saved = positions.current.get(id);
    el.scrollTop = saved?.top ?? el.scrollHeight;
    if (saved?.key) {
      const anchor = el.querySelector<HTMLElement>(
        '[data-message="' + CSS.escape(saved.key) + '"]',
      );
      if (anchor)
        el.scrollTop +=
          anchor.getBoundingClientRect().top - (saved.offset ?? 0);
    }
    const observer = new ResizeObserver(() => {
      if (!positions.current.has(id)) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    if (el.lastElementChild) observer.observe(el.lastElementChild);
    function record() {
      if (!el) return;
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
  }, [id, browsing]);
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
    if (!positions.current.has(id)) el.scrollTop = el.scrollHeight;
  }, [messages, id, browsing]);
  return viewport;
}
