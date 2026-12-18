import { tr } from "./i18n";
import { filterEmoji, useDisplay } from "./display";
import { forProfile } from "./stream";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import highlight from "rehype-highlight";
import { useEffect, useState, useMemo, useRef } from "react";
import { ImageOff, RefreshCw } from "lucide-react";
import { screenshotLinks } from "./screenshots";
import { ImagePreview } from "./Images";
import type { Components } from "react-markdown";

function Picture({
  path,
  alt,
  profile,
  streaming,
}: {
  path: string;
  alt: string;
  profile: string;
  streaming: boolean;
}) {
  const [url, set] = useState<string>();
  const [attempt, retry] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  const filename = path.split("/").pop()!;
  const label = alt || filename;
  useEffect(() => {
    const el = box.current;
    if (!el || streaming) return;
    let alive = true;
    const load = async () => {
      try {
        const data = await forProfile(profile)?.Screenshot?.(path);
        if (alive) set(data || "");
      } catch {
        if (alive) set("");
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (alive && entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          void load();
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [path, profile, streaming, attempt]);
  return (
    <span className="reply-screenshot" ref={box}>
      {url ? (
        <ImagePreview
          url={url}
          label={label}
          filename={filename}
          caption
          onError={() => set("")}
        />
      ) : url === "" ? (
        <button
          className="image-retry"
          type="button"
          onClick={() => {
            set(undefined);
            retry((n) => n + 1);
          }}
          title={path}
        >
          <ImageOff />
          <span>
            <strong>{label}</strong>
            {tr("Снимок недоступен. Загрузить ещё раз")}
          </span>
          <RefreshCw />
        </button>
      ) : (
        <span className="image-loading" role="status">
          {streaming ? label : tr("Загружаем снимок…")}
        </span>
      )}
    </span>
  );
}
export function RichText({
  text,
  profile = "",
  streaming = false,
  document = false,
}: {
  text: string;
  profile?: string;
  streaming?: boolean;
  document?: boolean;
}) {
  const hide = useDisplay((s) => s.hideEmoji);
  const components = useMemo<Components>(
    () => ({
      img: ({ node, src, alt }) => {
        const path = node?.properties["data-nexora-screenshot"];
        if (!document && typeof path === "string")
          return (
            <Picture
              key={profile + ":" + path}
              profile={profile}
              path={path}
              alt={alt ?? ""}
              streaming={streaming}
            />
          );
        if (!document && typeof src === "string" && /^https?:\/\//i.test(src))
          return (
            <a href={src} rel="noreferrer" target="_blank">
              {alt || src}
            </a>
          );
        return <span>{alt || (document ? "" : tr("Снимок недоступен"))}</span>;
      },
      a: ({ href, children }) =>
        href && /^https?:\/\//i.test(href) ? (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
    }),
    [profile, document, streaming],
  );
  return (
    <div className="prose min-w-0 wrap-anywhere">
      <Markdown
        skipHtml
        remarkPlugins={hide && !document ? [gfm, filterEmoji] : [gfm]}
        rehypePlugins={[
          ...(!document ? [screenshotLinks] : []),
          ...(!streaming && (!document || text.length <= 128 * 1024)
            ? [highlight]
            : []),
        ]}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
