import { memo, useLayoutEffect, useRef } from "react";
import type { Message } from "./shared/contracts";
import spark from "./spark.svg";
export const Bubble = memo(function Bubble({ message }: { message: Message }) {
  return (
    <div
      data-message={message.id}
      className={
        message.role === "assistant" ? "flex items-start gap-3" : "user"
      }
    >
      {message.role === "assistant" && (
        <img src={spark} alt="Nexora" className="avatar" />
      )}
      {message.images?.map((url, i) => (
        <img key={i} src={url} alt="Вложение" className="thumb" />
      ))}
      <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">
        {message.text || "…"}
      </p>
    </div>
  );
});

export function useReadingPosition(
  id: number,
  browsing: boolean,
  messages: Message[],
) {
  const viewport = useRef<HTMLElement>(null);
  const positions = useRef(new Map<number, number>());
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    el.scrollTop = positions.current.get(id) ?? el.scrollHeight;
    function record() {
      if (!el) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 48)
        positions.current.delete(id);
      else positions.current.set(id, el.scrollTop);
    }
    el.addEventListener("scroll", record);
    return () => el.removeEventListener("scroll", record);
  }, [id, browsing]);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (el && !positions.current.has(id)) el.scrollTop = el.scrollHeight;
  }, [messages, id, browsing]);
  return viewport;
}
