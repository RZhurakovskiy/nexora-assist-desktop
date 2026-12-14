import Markdown from "react-markdown";
import gfm from "remark-gfm";
import highlight from "rehype-highlight";
import { useEffect, useState } from "react";

function Picture({ path, alt }: { path: string; alt: string }) {
  const [url, set] = useState("");
  useEffect(() => {
    let alive = true;
    set("");
    if (/^screenshots\/[a-zA-Z0-9-]+[.]png$/.test(path))
      void window.go?.codex?.Bridge.Screenshot?.(path)
        .then((value) => {
          if (alive) set(value);
        })
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [path]);
  if (/^https?:\/\//i.test(path))
    return (
      <a href={path} rel="noreferrer" target="_blank">
        {alt || path}
      </a>
    );
  return url ? (
    <a href={url} download={path.split("/").pop()}>
      <img loading="lazy" className="thumb" src={url} alt={alt} />
    </a>
  ) : (
    <span>{alt || path}</span>
  );
}
export function RichText({ text }: { text: string }) {
  return (
    <div className="prose min-w-0 wrap-anywhere">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        rehypePlugins={[highlight]}
        components={{
          img: ({ src, alt }) => (
            <Picture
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
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
