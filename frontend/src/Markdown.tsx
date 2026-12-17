import { filterEmoji, useDisplay } from "./display";
import { forProfile } from "./stream";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import highlight from "rehype-highlight";
import { useEffect, useState, useMemo } from "react";
import { ImagePreview } from "./Images";
import type { Components } from "react-markdown";

function Picture({
  path,
  alt,
  profile,
}: {
  path: string;
  alt: string;
  profile: string;
}) {
  const [url, set] = useState("");
  useEffect(() => {
    let alive = true;
    set("");
    if (/^screenshots\/[a-zA-Z0-9-]+[.]png$/.test(path))
      void forProfile(profile)
        ?.Screenshot?.(path)
        .then((value) => {
          if (alive) set(value);
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [path, profile]);
  if (/^https?:\/\//i.test(path))
    return (
      <a href={path} rel="noreferrer" target="_blank">
        {alt || path}
      </a>
    );
  return url ? (
    <ImagePreview
      url={url}
      label={alt || "Снимок проекта"}
      filename={path.split("/").pop()}
    />
  ) : (
    <span>{alt || path}</span>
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
      img: ({ src, alt }) =>
        document ? (
          <span>{alt}</span>
        ) : (
          <Picture
            profile={profile}
            path={typeof src === "string" ? src : ""}
            alt={alt ?? ""}
          />
        ),
      a: ({ href, children }) =>
        href && /^https?:\/\//i.test(href) ? (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
    }),
    [profile, document],
  );
  return (
    <div className="prose min-w-0 wrap-anywhere">
      <Markdown
        skipHtml
        remarkPlugins={hide && !document ? [gfm, filterEmoji] : [gfm]}
        rehypePlugins={
          streaming || (document && text.length > 128 * 1024) ? [] : [highlight]
        }
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
