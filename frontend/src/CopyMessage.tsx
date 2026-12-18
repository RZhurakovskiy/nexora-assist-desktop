import { tr } from "./i18n";
import { useState, useEffect } from "react";
import { Check, Copy } from "lucide-react";

export function CopyMessage({ text, label }: { text: string; label: string }) {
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
  const title = result === "copied" ? tr("Скопировано") : label;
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
      {result === "failed" && (
        <span role="alert">{tr("Не удалось скопировать")}</span>
      )}
    </>
  );
}
