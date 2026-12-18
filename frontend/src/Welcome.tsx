import { tr } from "./i18n";
import { useWindowVisible } from "./visibility";
import ribbon from "./ribbon.svg";

export function Welcome({ project }: { project: boolean }) {
  const visible = useWindowVisible();
  return (
    <div className="welcome mx-auto flex min-h-full flex-col items-center justify-center px-5 py-4 text-center">
      <div className="emblem" aria-hidden="true">
        <svg
          className={visible ? undefined : "paused"}
          viewBox="0 0 280 88"
          fill="none"
        >
          <defs>
            <path id="glint" d="M0 -9Q1 -1 8 0Q1 1 0 9Q-1 1 -8 0Q-1 -1 0 -9" />
            <linearGradient id="tail">
              <stop stopColor="currentColor" stopOpacity="0" />
              <stop offset="1" stopColor="currentColor" />
            </linearGradient>
            <path
              id="meteor"
              d="M-58 0 L0 -1.4 Q3 0 0 1.4Z"
              fill="url(#tail)"
            />
          </defs>
          <g className="meteors">
            <g transform="translate(98 12)">
              <use href="#meteor" />
            </g>
            <g transform="translate(267 22)">
              <use href="#meteor" />
            </g>
            <g transform="translate(111 46)">
              <use href="#meteor" />
            </g>
          </g>
          <g fill="currentColor">
            <use href="#glint" x="78" y="31" />
            <use href="#glint" transform="translate(230 56) scale(.46)" />
            <use href="#glint" transform="translate(208 24) scale(.62)" />
            <circle cx="49" cy="52" r="2" />
            <circle cx="92" cy="66" r="1.5" />
            <circle cx="193" cy="41" r="2" />
          </g>
        </svg>
        <img src={ribbon} alt="" />
      </div>
      <h1 className="mt-4">{tr("О чём поговорим?")}</h1>
      <p className="caption mt-2">
        {project ? tr("Опишите задачу для проекта") : tr("Задайте вопрос")}
      </p>
    </div>
  );
}
