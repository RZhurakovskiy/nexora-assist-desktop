import { tr } from "./i18n";
import { useWindowVisible } from "./visibility";
import { useEffect, useState } from "react";
import { ShieldQuestion } from "lucide-react";

export function Activity({
  label,
  since,
  approval,
}: {
  label: string;
  since: number;
  approval: boolean;
}) {
  const visible = useWindowVisible();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible]);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const [status, command] = label.split("\n");
  return (
    <span
      className="activity"
      data-paused={!visible}
      title={approval ? undefined : command}
    >
      {approval ? <ShieldQuestion aria-hidden /> : <Pulse />}
      <span role="status">{approval ? tr("Жду разрешения") : tr(status)}…</span>
      <span className="elapsed">
        ·{" "}
        {seconds < 60
          ? seconds + (" " + tr("сек"))
          : Math.floor(seconds / 60) +
            (" " + tr("мин") + " ") +
            (seconds % 60) +
            (" " + tr("сек"))}
      </span>
    </span>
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
