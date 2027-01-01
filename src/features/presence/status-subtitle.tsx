import { useEffect, useState } from "react";
import { formatPresenceStatus } from "../../shared/time-format";
import type { Participant } from "../../shared/types";

interface StatusSubtitleProps {
  partner: Participant | null;
  connectionState: "connecting" | "open" | "reconnecting" | "closed";
}

export function StatusSubtitle({ partner, connectionState }: StatusSubtitleProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  if (connectionState === "reconnecting") {
    return (
      <span className="flex items-center gap-1.5 text-[11px] font-medium text-warning">
        <span className="h-1.5 w-1.5 rounded-full bg-warning animate-dot-pulse" />
        Reconnecting...
      </span>
    );
  }

  const display = formatPresenceStatus(partner, nowMs);
  return (
    <span className="flex items-center gap-1.5 text-[11px] text-ink-muted">
      {display.isActiveNow && (
        <span className="h-1.5 w-1.5 rounded-full bg-online animate-dot-pulse" />
      )}
      <span className={display.isActiveNow ? "font-medium text-online" : ""}>{display.label}</span>
    </span>
  );
}
