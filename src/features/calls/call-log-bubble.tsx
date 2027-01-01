import { Phone, PhoneMissed, Video } from "lucide-react";
import type { ChatMessage } from "../../shared/types";
import { formatDuration } from "../media/media-helpers";

export function CallLogBubble({ message }: { message: ChatMessage }) {
  const meta = message.call_meta;
  const isMissed = meta?.status === "missed" || meta?.status === "declined";
  const label =
    meta?.status === "missed"
      ? "Missed"
      : meta?.status === "declined"
        ? "Declined"
        : meta?.duration_seconds
          ? formatDuration(meta.duration_seconds)
          : "Ended";

  return (
    <div className="glass-surface flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs">
      {isMissed ? (
        <PhoneMissed className="h-3.5 w-3.5 text-danger" />
      ) : meta?.mode === "audio" ? (
        <Phone className="h-3.5 w-3.5 text-accent" />
      ) : (
        <Video className="h-3.5 w-3.5 text-accent" />
      )}
      <span className={`tabular-nums font-medium ${isMissed ? "text-danger" : "text-ink-muted"}`}>
        {label}
      </span>
    </div>
  );
}
