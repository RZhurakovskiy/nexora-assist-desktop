import { useEffect, useRef } from "react";
import ribbon from "./ribbon.svg";

export function Welcome({ project }: { project: boolean }) {
  const sky = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const svg = sky.current!;
    const sync = () => svg.classList.toggle("paused", document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  return (
    <div className="welcome mx-auto flex min-h-full flex-col items-center justify-center px-5 py-4 text-center">
      <div className="emblem" aria-hidden="true">
        <svg ref={sky} viewBox="0 0 280 88" fill="none">
          <defs>
            <path id="glint" d="M0 -9Q1 -1 8 0Q1 1 0 9Q-1 1 -8 0Q-1 -1 0 -9" />
          </defs>
          <path
            d="M5 48 Q39 22 107 37 C132 42 150 52 173 55 Q240 65 275 40"
            stroke="currentColor"
            strokeDasharray="1 6"
            strokeLinecap="round"
          />
          <g className="comet" fill="currentColor">
            <circle r="8" opacity=".16" />
            <circle r="4.5" />
            <circle r="2" fill="var(--bg)" />
            <circle cx="-10" r="2.5" opacity=".8" />
            <circle cx="-17" r="1.8" opacity=".55" />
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
      <h1 className="mt-4">О чём поговорим?</h1>
      <p className="caption mt-2">
        {project ? "Опишите задачу для проекта" : "Задайте вопрос"}
      </p>
    </div>
  );
}
