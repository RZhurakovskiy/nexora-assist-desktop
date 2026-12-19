import { tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { Download, Gamepad2, Pause, Play, Sparkles } from "lucide-react";
import { ImagePreview } from "./Images";
import type { GeneratedImage } from "./shared/contracts";
import "./generation.css";

const width = 640,
  height = 240;
const clamp = (x: number) => Math.max(20, Math.min(width - 20, x));
function newRound() {
  return {
    x: 320,
    target: 320,
    score: 0,
    lives: 3,
    elapsed: 0,
    next: 0.45,
    drops: [
      { x: 320, y: 105, speed: 90, rock: false },
      { x: 154, y: 62, speed: 105, rock: true },
      { x: 510, y: 20, speed: 83, rock: false },
    ],
  };
}
type Round = ReturnType<typeof newRound>;

function tick(r: Round, dt: number, dir: number) {
  r.elapsed += dt;
  if (dir) r.target = clamp(r.x + dir * 350 * dt);
  r.x +=
    Math.sign(r.target - r.x) * Math.min(Math.abs(r.target - r.x), dt * 650);
  if (r.elapsed >= r.next) {
    r.next = r.elapsed + Math.max(0.36, 0.76 - r.elapsed * 0.006);
    r.drops.push({
      x: 20 + Math.random() * 600,
      y: -14,
      rock: Math.random() < 0.33,
      speed: 95 + Math.min(110, r.elapsed * 3) + Math.random() * 40,
    });
  }
  r.drops = r.drops.filter((d) => {
    d.y += dt * d.speed;
    if (Math.abs(d.y - 207) < 16 && Math.abs(d.x - r.x) < 25) {
      if (d.rock) r.lives = Math.max(0, r.lives - 1);
      else r.score++;
      return false;
    }
    return d.y < height + 15;
  });
}

function sky(c: CanvasRenderingContext2D) {
  const g = c.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, "#0c102b");
  g.addColorStop(0.64, "#342769");
  g.addColorStop(1, "#b864a2");
  c.fillStyle = g;
  c.fillRect(0, 0, width, height);
  const glow = c.createRadialGradient(440, 155, 4, 440, 155, 245);
  glow.addColorStop(0, "#8765e999");
  glow.addColorStop(1, "#7655ed00");
  c.fillStyle = glow;
  c.fillRect(0, 0, width, height);
  for (let i = 1; i < 175; i++) {
    c.fillStyle = i % 4 ? "#f4ebff88" : "#fff";
    c.fillRect(
      (i * 137.1) % width,
      (i * i * 23.4) % 218,
      i % 6 ? 1 : 2,
      i % 6 ? 1 : 2,
    );
  }
  c.save();
  c.translate(540, 74);
  c.rotate(-0.34);
  c.strokeStyle = "#b49cff";
  c.lineWidth = 3;
  c.beginPath();
  c.ellipse(0, 0, 60, 10, 0, 0, Math.PI * 2);
  c.stroke();
  const planet = c.createLinearGradient(0, -32, 0, 32);
  planet.addColorStop(0, "#d4afff");
  planet.addColorStop(0.5, "#8664da");
  planet.addColorStop(1, "#49318b");
  c.fillStyle = planet;
  c.beginPath();
  c.arc(0, 0, 32, 0, Math.PI * 2);
  c.fill();
  c.beginPath();
  c.ellipse(0, 0, 60, 10, 0, 0, Math.PI);
  c.stroke();
  c.restore();
  for (let j = 0; j < 3; j++) {
    c.fillStyle = ["#51387d", "#30255d", "#171937"][j];
    c.beginPath();
    c.moveTo(0, height);
    for (let i = 0; i < 22; i++)
      c.lineTo(
        i * 32,
        171 +
          j * 24 +
          Math.sin(i * 12.32) * 24 +
          Math.sin(i * 5.4 + j * 4) * 14,
      );
    c.lineTo(width, height);
    c.fill();
  }
}
function draw(c: CanvasRenderingContext2D, r: Round) {
  sky(c);
  for (const d of r.drops) {
    c.save();
    c.translate(d.x, d.y);
    c.shadowColor = d.rock ? "#ff586e" : "#ffd064";
    c.shadowBlur = 14;
    c.fillStyle = d.rock ? "#ff706c" : "#ffe580";
    c.beginPath();
    if (d.rock) {
      c.arc(0, 0, 11, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#a63456";
      c.beginPath();
      c.arc(-3, -2, 4, 0, Math.PI * 2);
      c.arc(4, 4, 2, 0, Math.PI * 2);
    } else
      for (let i = 0; i < 10; i++) {
        let a = (i * Math.PI) / 5,
          rad = i % 2 ? 6 : 14;
        c.lineTo(Math.sin(a) * rad, -Math.cos(a) * rad);
      }
    c.fill();
    c.restore();
  }
  c.save();
  c.translate(r.x, 207);
  c.fillStyle = "#6ce8ff";
  c.shadowColor = "#74e9ff";
  c.shadowBlur = 12;
  c.beginPath();
  c.moveTo(-6, 6);
  c.lineTo(0, 21 + 3 * Math.sin(r.elapsed * 25));
  c.lineTo(6, 6);
  c.fill();
  c.shadowBlur = 0;
  c.fillStyle = "#eeeaff";
  c.beginPath();
  c.moveTo(0, -19);
  c.lineTo(21, 12);
  c.lineTo(0, 6);
  c.lineTo(-21, 12);
  c.fill();
  c.fillStyle = "#8256ec";
  c.beginPath();
  c.arc(0, -2, 5, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function Starfall() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const round = useRef(newRound());
  const keys = useRef(new Set<string>());
  const [mode, setMode] = useState<"intro" | "play" | "pause" | "end">("intro");
  const [hud, setHud] = useState({ score: 0, lives: 3 });
  const pause = () => {
    keys.current.clear();
    setMode((m) => (m === "play" ? "pause" : m));
  };
  useEffect(() => {
    const node = canvas.current!;
    const ctx = node.getContext("2d");
    if (!ctx) return;
    const r = round.current;
    draw(ctx, r);
    if (mode !== "play") return;
    let last = performance.now(),
      frame = 0;
    function step(now: number) {
      const score = r.score,
        lives = r.lives;
      tick(
        r,
        Math.min(0.045, (now - last) / 1000),
        Number(keys.current.has("ArrowRight")) -
          Number(keys.current.has("ArrowLeft")),
      );
      last = now;
      draw(ctx!, r);
      if (score !== r.score || lives !== r.lives)
        setHud({ score: r.score, lives: r.lives });
      if (!r.lives) {
        setMode("end");
        return;
      }
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    const hide = () => {
      if (document.hidden) pause();
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) pause();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("blur", pause);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("blur", pause);
    };
  }, [mode]);
  const playing = mode === "play";
  return (
    <section className="generation">
      <header>
        <Sparkles size={16} />
        {tr("Создаю изображение…")}{" "}
        <span className="ml-auto">{tr("Звездопад")}</span>
      </header>
      <div className="starfield">
        <canvas
          width={width}
          height={height}
          ref={canvas}
          tabIndex={playing ? 0 : -1}
          aria-label={tr(
            "Звездопад. Ловите звёзды и избегайте метеоров. Управление мышью или стрелками.",
          )}
          onBlur={pause}
          onKeyDown={(e) => {
            if (!playing) return;
            if (e.key === "Escape" || e.key === " ") {
              e.preventDefault();
              pause();
            } else if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              keys.current.add(e.key);
            }
          }}
          onKeyUp={(e) => keys.current.delete(e.key)}
          onPointerMove={(e) => {
            if (playing) {
              const b = e.currentTarget.getBoundingClientRect();
              round.current.target = clamp(
                ((e.clientX - b.left) * width) / b.width,
              );
            }
          }}
        />
        {playing ? (
          <>
            <div className="star-score">
              ★ {hud.score} <span>{"♥".repeat(hud.lives)}</span>
            </div>
            <button
              className="star-pause"
              aria-label={tr("Пауза")}
              onPointerDown={(e) => e.preventDefault()}
              onClick={pause}
            >
              <Pause size={16} />
            </button>
          </>
        ) : (
          <div className="star-menu">
            <strong>
              {mode === "intro"
                ? tr("Звездопад")
                : mode === "end"
                  ? tr("Финиш ·") + " " + hud.score + " ★"
                  : tr("Пауза")}
            </strong>
            <span>
              {mode === "intro"
                ? tr("Пока создаётся изображение, можно поиграть")
                : tr("Лови звёзды, избегай метеоров")}
            </span>
            <button
              onClick={() => {
                if (mode === "end") {
                  round.current = newRound();
                  setHud({ lives: 3, score: 0 });
                }
                setMode("play");
                canvas.current?.focus({ preventScroll: true });
              }}
            >
              {mode === "intro" ? <Gamepad2 size={18} /> : <Play size={16} />}{" "}
              {mode === "intro"
                ? tr("Играть")
                : mode === "pause"
                  ? tr("Продолжить")
                  : tr("Ещё раз")}
            </button>
          </div>
        )}
      </div>
      <footer>
        {mode === "intro" ? (
          <>
            {tr("Лови звёзды, избегай метеоров")}{" "}
            <span>{tr("Мышь или ← →")}</span>
          </>
        ) : (
          <>
            {tr("Управление мышью или ← →")} <span>{tr("Esc · пауза")}</span>
          </>
        )}
      </footer>
    </section>
  );
}

export function Generation({ image }: { image: GeneratedImage }) {
  const [saveError, setSaveError] = useState(false);
  const [broken, setBroken] = useState(false);
  const [media, loaded] = useState<string>();
  useEffect(() => {
    if (image.owner && image.status === "ready")
      void window.go?.claude?.Service.Media(image.owner, image.id)
        .then(loaded)
        .catch(() => setBroken(true));
  }, [image.owner, image.status, image.id]);
  if (image.status === "running")
    return image.kind === "video" ? (
      <p role="status">{tr("Создаю видео…")}</p>
    ) : (
      <Starfall />
    );
  if (image.owner && !media && !broken) return <p>{tr("Загрузка…")}</p>;
  const url = media || image.url;
  if (!url || (broken && image.kind !== "video"))
    return (
      <p role="status">
        {image.kind === "video"
          ? tr("Предпросмотр видео недоступен.")
          : image.status === "failed"
            ? tr("Не удалось создать изображение.")
            : tr("Предпросмотр изображения недоступен.")}
      </p>
    );
  const [mime, bytes] = url.split(",");
  const format = mime.split(";")[0].split("/")[1];
  return (
    <div className="generation">
      {image.kind === "video" ? (
        broken ? (
          <p role="status">{tr("Предпросмотр видео недоступен.")}</p>
        ) : (
          <video controls src={url} onError={() => setBroken(true)} />
        )
      ) : (
        <ImagePreview
          url={url}
          label={tr("Созданное изображение")}
          onError={() => setBroken(true)}
        />
      )}
      <footer>
        {image.kind === "video" ? tr("Видео готово") : tr("Изображение готово")}
        <button
          onClick={async () => {
            setSaveError(false);
            try {
              await window.go!.main!.ChatFiles.Save(format, bytes);
            } catch {
              setSaveError(true);
            }
          }}
        >
          <Download size={16} /> {tr("Скачать")}
        </button>
        {saveError && (
          <span role="alert">{tr("Не удалось сохранить файл")}</span>
        )}
      </footer>
    </div>
  );
}
