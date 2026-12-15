import { useEffect, useState } from "react";
import { Terminal, ShieldQuestion } from "lucide-react";

export function Activity({
  label,
  since,
  approval,
}: {
  label: string;
  since: number;
  approval: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const [status, command] = label.split("\n");
  return (
    <div className="activity">
      <div className="flex flex-wrap items-center gap-2">
        {approval ? <ShieldQuestion aria-hidden /> : <Pulse />}
        <span role="status">{approval ? "Жду разрешения" : status}…</span>
        <span className="elapsed">
          ·{" "}
          {seconds < 60
            ? seconds + " сек"
            : Math.floor(seconds / 60) + " мин " + (seconds % 60) + " сек"}
        </span>
      </div>
      {!approval && command && (
        <div className="command-preview flex items-center gap-2">
          <Terminal aria-hidden />
          <code className="truncate" title={command}>
            {command}
          </code>
        </div>
      )}
    </div>
  );
}

function Pulse() {
  return (
    <span aria-hidden className="pulse">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
