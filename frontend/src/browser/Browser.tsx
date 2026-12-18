import { tr } from "../i18n";
import { useWindowVisible } from "../visibility";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Globe,
  LoaderCircle,
  MessageSquare,
  RotateCw,
  X,
} from "lucide-react";
import { address } from "./address";
import "./browser.css";

type Status = {
  url: string;
  back: boolean;
  forward: boolean;
  loading: boolean;
  error: string;
};
type Action =
  "open" | "back" | "forward" | "reload" | "close" | "layout" | "status";
type Bounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
};
export type BrowserBridge = {
  Command(request: {
    profile: string;
    action: Action;
    url: string;
    bounds: Bounds;
  }): Promise<Status>;
};
type Props = {
  target?: { url: string };
  profile: string;
  visible: boolean;
  covered: boolean;
  onBack: () => void;
};
const empty: Status = {
  url: "",
  back: false,
  forward: false,
  loading: false,
  error: "",
};
const hidden = { x: 0, y: 0, width: 0, height: 0, scale: 1 };
let queue = Promise.resolve();

export function Browser({ profile, visible, covered, onBack, target }: Props) {
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState(empty);
  const [warning, warn] = useState("");
  const [version, bump] = useState(0);
  const history = useRef<string[]>([]);
  const cursor = useRef(-1);
  const area = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const bridge = window.go?.browser?.Service;
  const shown = useWindowVisible();
  const active = visible && !covered && shown;
  const live = useRef(true);
  function bounds() {
    if (!active || !area.current) return hidden;
    const { x, y, width, height } = area.current.getBoundingClientRect();
    return { x, y, width, height, scale: devicePixelRatio };
  }
  function command(action: Action, url = "", box = bounds()) {
    if (!bridge) return;
    queue = queue.then(async () => {
      try {
        const next = await bridge.Command({
          action,
          profile,
          url,
          bounds: box,
        });
        if (live.current) setStatus(next);
      } catch {
        if (live.current)
          setStatus({
            ...empty,
            error: tr("Не удалось открыть встроенный браузер."),
          });
      }
    });
  }
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      command("close", "", hidden);
    };
  }, [profile]);
  useLayoutEffect(() => {
    if (!active) {
      command("layout", "", hidden);
      return;
    }
    field.current?.focus();
    const resize = () => command("layout");
    let dpi = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    function monitorChanged() {
      dpi.removeEventListener("change", monitorChanged);
      dpi = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
      dpi.addEventListener("change", monitorChanged);
      resize();
    }
    dpi.addEventListener("change", monitorChanged);
    const observer = new ResizeObserver(resize);
    observer.observe(area.current!);
    window.addEventListener("resize", resize);
    resize();
    return () => {
      dpi.removeEventListener("change", monitorChanged);
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [active]);
  useEffect(() => {
    if (!bridge || !active) return;
    let waiting = false;
    const timer = setInterval(() => {
      if (waiting) return;
      waiting = true;
      command("status");
      void queue.then(() => {
        waiting = false;
      });
    }, 300);
    return () => clearInterval(timer);
  }, [active, bridge]);
  useEffect(() => {
    if (status.url) setDraft(status.url);
  }, [status.url]);
  const opened = useRef<Props["target"]>(undefined);
  useEffect(() => {
    if (active && target && target !== opened.current) {
      opened.current = target;
      setDraft(target.url);
      navigate("open", target.url);
    }
  }, [active, target]);
  function navigate(
    action: "open" | "back" | "forward" | "reload",
    requested = draft,
  ) {
    warn("");
    const url = address(action === "open" ? requested : status.url);
    if (!url) {
      warn(tr("Введите адрес HTTP или HTTPS без логина и пароля."));
      return;
    }
    if (bridge) {
      command(action, url.href);
      return;
    }
    if (
      window.go ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      warn(tr("Для просмотра сайта откройте настольное приложение."));
      return;
    }
    if (action === "open") {
      history.current.splice(++cursor.current, Infinity, url.href);
    } else if (action === "back") cursor.current--;
    else if (action === "forward") cursor.current++;
    const current = history.current[cursor.current];
    setDraft(current);
    setStatus({
      ...empty,
      url: current,
      loading: true,
      back: cursor.current > 0,
      forward: cursor.current < history.current.length - 1,
    });
    bump((n) => n + 1);
  }
  function close() {
    command("close", "", hidden);
    history.current = [];
    cursor.current = -1;
    setStatus(empty);
    setDraft("");
    warn("");
    onBack();
  }
  return (
    <div className="browser" hidden={!visible}>
      <form
        className="browser-tools"
        onSubmit={(e) => {
          e.preventDefault();
          navigate("open");
        }}
      >
        <button type="button" className="return-chat" onClick={onBack}>
          <MessageSquare />
          {tr("К чату")}
        </button>
        <button
          type="button"
          className="icon"
          aria-label={tr("Назад")}
          disabled={!status.back}
          onClick={() => navigate("back")}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          className="icon"
          aria-label={tr("Вперёд")}
          disabled={!status.forward}
          onClick={() => navigate("forward")}
        >
          <ArrowRight />
        </button>
        <button
          type="button"
          className="icon"
          aria-label={tr("Обновить")}
          disabled={!status.url}
          onClick={() => navigate("reload")}
        >
          {status.loading ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <RotateCw />
          )}
        </button>
        <div className="address">
          <input
            ref={field}
            aria-label={tr("Адрес сайта")}
            autoComplete="off"
            spellCheck={false}
            placeholder={tr("example.com или localhost:5173")}
            value={draft}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button
            type="submit"
            className="icon"
            aria-label={tr("Открыть")}
            disabled={!draft.trim()}
          >
            <ArrowUpRight />
          </button>
        </div>
        <button
          type="button"
          className="icon"
          aria-label={tr("Закрыть браузер")}
          onClick={close}
        >
          <X />
        </button>
      </form>
      {(warning || status.error) && (
        <p role="alert" className="browser-alert">
          {warning || tr(status.error ?? "")}
        </p>
      )}
      <div className="browser-page" ref={area} aria-busy={status.loading}>
        {!status.url ? (
          <div className="browser-start">
            <Globe />
            <h2>{tr("Встроенный браузер")}</h2>
            <p className="caption">
              {tr("Введите адрес сайта и нажмите Enter.")}
            </p>
          </div>
        ) : (
          !window.go && (
            <iframe
              key={version}
              title={tr("Локальный предпросмотр")}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              src={status.url}
              onLoad={() => setStatus((old) => ({ ...old, loading: false }))}
            />
          )
        )}
      </div>
    </div>
  );
}
