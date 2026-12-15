import { useEffect, useState } from "react";
import { Clock3, Terminal, ShieldQuestion } from "lucide-react";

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
    <div className="activity mt-2 flex items-center justify-center gap-2">
      {approval ? (
        <ShieldQuestion aria-hidden />
      ) : command ? (
        <Terminal aria-hidden />
      ) : (
        <Pulse />
      )}
      <span role="status">{approval ? "Жду разрешения" : status}</span>
      {!approval && command && (
        <code className="truncate" title={command}>
          {command}
        </code>
      )}
      <span className="elapsed flex items-center gap-1">
        <Clock3 aria-hidden />
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
    </div>
  );
}

export function Pulse() {
  return (
    <span aria-hidden className="pulse">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
