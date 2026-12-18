import { Languages } from "lucide-react";
import { useState } from "react";
import {
  tr,
  languages,
  codes,
  chooseLanguage,
  interfaceChoice,
  replyChoice,
  useLanguage,
  type Preference,
} from "./i18n";
import "./languages.css";

function Picker({ reply = false }: { reply?: boolean }) {
  const [replyLanguage, setReply] = useState(replyChoice);
  const current = reply ? replyLanguage : interfaceChoice;
  const label = reply ? tr("Язык ответов") : tr("Язык интерфейса");
  const options: Preference[] = ["auto", ...codes];
  return (
    <div role="group" aria-label={label} className="language-picker">
      {options.map((code) => (
        <button
          type="button"
          key={code}
          lang={code === "auto" ? undefined : code}
          aria-pressed={current === code}
          onClick={() => {
            chooseLanguage(code, reply);
            if (reply) setReply(code);
          }}
        >
          {code === "auto"
            ? tr(reply ? "Автоматически" : "Как в системе")
            : languages[code]}
        </button>
      ))}
    </div>
  );
}
export function LanguageSettings({ compact = false }: { compact?: boolean }) {
  useLanguage();
  if (compact)
    return (
      <div className="language-compact">
        <Picker />
      </div>
    );
  return (
    <section className="language-settings">
      <h3>
        <Languages size={18} />
        {tr("Язык и регион")}
      </h3>
      <span>{tr("Язык интерфейса")}</span>
      <Picker />
      <span>{tr("Язык ответов")}</span>
      <Picker reply />
      <small className="caption">
        {tr("Применяется со следующего сообщения")}
      </small>
    </section>
  );
}
