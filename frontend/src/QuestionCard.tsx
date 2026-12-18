import { tr } from "./i18n";
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  MessageCircleQuestion,
  CirclePause,
  Send,
} from "lucide-react";
import type { Message } from "./shared/contracts";
import "./questions.css";

type Reply = { option?: number; note: string };

export function QuestionCard({
  message,
  live,
  past,
  disabled,
  onAnswer,
}: {
  message: Message;
  live: boolean;
  past: boolean;
  disabled: boolean;
  onAnswer: (text: string, answers: string[][]) => void;
}) {
  const questions = message.questions!;
  const [index, go] = useState(0);
  const [collapsed, collapse] = useState(false);
  const [answers, setAnswers] = useState<Reply[]>(() =>
    questions.map(() => ({ note: "" })),
  );
  const state = message.questionState;
  const question = questions[index];
  const reply = answers[index];
  const multiple = questions.length > 1;
  const last = index === questions.length - 1;
  function edit(changes: Partial<Reply>) {
    setAnswers((values) =>
      values.map((value, i) =>
        i === index ? { ...value, ...changes } : value,
      ),
    );
  }
  const parts = answers.map(({ option, note }, i) =>
    [
      option === undefined ? "" : (questions[i].options?.[option] ?? ""),
      note.trim(),
    ].filter(Boolean),
  );
  const values = parts.map((answer) => answer.join("\n"));
  const text = multiple
    ? values.map((value, i) => i + 1 + ". " + value).join("\n\n")
    : values[0];
  const tooLong = text.length > 4000;
  const required = message.requiresAnswer;
  if (
    state === "sent" ||
    state === "closed" ||
    (required ? !live : past && !state)
  ) {
    return (
      <details className="question-past" data-message={message.id}>
        <summary>
          {required
            ? (state === "sent" ? tr("Ответ отправлен") : tr("Вопрос закрыт")) +
              " · "
            : ""}
          {questions[0].title}
        </summary>
        <p className="whitespace-pre-wrap">{message.text}</p>
      </details>
    );
  }
  return (
    <div className="question-card" data-message={message.id}>
      <button
        type="button"
        className="question-top"
        aria-expanded={!collapsed}
        onClick={() => collapse(!collapsed)}
      >
        {required ? (
          <CirclePause aria-hidden />
        ) : (
          <MessageCircleQuestion aria-hidden />
        )}
        {required
          ? tr("Жду вашего ответа")
          : collapsed
            ? question.title
            : tr("Вопрос к вам")}
        {multiple && (
          <span>
            {index + 1} {tr("из")} {questions.length}
          </span>
        )}
        <ChevronDown aria-hidden />
      </button>
      {!collapsed && (
        <fieldset disabled={disabled || state === "sending"}>
          <legend>{question.title}</legend>
          {question.options?.map((option, i) => (
            <button
              type="button"
              className="question-option"
              key={i}
              aria-pressed={reply.option === i}
              onClick={() =>
                edit({ option: reply.option === i ? undefined : i })
              }
            >
              <span aria-hidden>{reply.option === i ? <Check /> : i + 1}</span>
              <span>
                {option}
                {question.descriptions?.[i] && (
                  <small>{question.descriptions[i]}</small>
                )}
              </span>
            </button>
          ))}
          <textarea
            key={index}
            rows={2}
            maxLength={4000}
            value={reply.note}
            aria-label={
              reply.option === undefined
                ? tr("Свой ответ")
                : tr("Комментарий к выбору")
            }
            placeholder={
              reply.option === undefined
                ? tr("Свой ответ…")
                : tr("Добавить комментарий (необязательно)…")
            }
            onChange={(e) => edit({ note: e.target.value })}
          />
          {tooLong && (
            <p role="alert">{tr("Сократите ответ до 4000 символов.")}</p>
          )}
          {state === "failed" && (
            <p role="alert">
              {required
                ? tr("Не удалось передать ответ. Повторите отправку.")
                : tr("Ответ не подтверждён. Проверьте беседу перед повтором.")}
            </p>
          )}
          <div className="question-buttons">
            {index > 0 && (
              <button type="button" onClick={() => go(index - 1)}>
                <ArrowLeft aria-hidden />
                {tr("Назад")}
              </button>
            )}
            <span className="caption">
              {state === "sending"
                ? tr("Отправляем…")
                : required
                  ? tr("Продолжу после ответа")
                  : live
                    ? tr("Отправится как дополнение")
                    : tr("Отправится в этот чат")}
            </span>
            {last ? (
              <button
                type="button"
                className="question-send"
                disabled={tooLong || values.some((v) => !v)}
                onClick={() => onAnswer(text, parts)}
              >
                {tr("Отправить ответ")}
                <Send aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                className="question-send"
                disabled={!values[index]}
                onClick={() => go(index + 1)}
              >
                {tr("Далее")}
                <ArrowRight aria-hidden />
              </button>
            )}
          </div>
        </fieldset>
      )}
    </div>
  );
}
