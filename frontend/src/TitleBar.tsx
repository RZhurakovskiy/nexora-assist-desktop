import { tr, useLanguage } from "./i18n";
import { useEffect, useState } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import ribbon from "./ribbon.svg";

export function TitleBar() {
  useLanguage();
  const api = window.runtime;
  const [max, setMax] = useState(false);
  useEffect(() => {
    const sync = () => void api?.WindowIsMaximised?.().then(setMax);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [api]);
  const toggle = () => api?.WindowToggleMaximise?.();
  const MaxIcon = max ? Copy : Square;
  return (
    <div className="titlebar">
      <div className="window-brand" onDoubleClick={toggle}>
        <img src={ribbon} alt="" draggable={false} />
        <div>
          Nexora <b>Assistant</b>
          <small>Desktop</small>
        </div>
      </div>
      {api?.Quit && (
        <>
          <button title={tr("Свернуть")} onClick={() => api.WindowMinimise?.()}>
            <Minus />
          </button>
          <button
            title={max ? tr("Восстановить") : tr("Развернуть")}
            onClick={toggle}
          >
            <MaxIcon />
          </button>
          <button
            title={tr("Закрыть окно")}
            className="window-close"
            onClick={() => api.Quit?.()}
          >
            <X />
          </button>
        </>
      )}
    </div>
  );
}
