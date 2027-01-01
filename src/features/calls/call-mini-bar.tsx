import { Maximize2, Mic, MicOff, PhoneOff } from "lucide-react";
import { hapticLight } from "../../shared/feedback/haptics";

interface CallMiniBarProps {
  isVideo: boolean;
  peerName: string;
  initial: string;
  statusText: string;
  micMuted: boolean;
  onExpand: () => void;
  onToggleMic: () => void;
  onEnd: () => void;
}

export function CallMiniBar({
  isVideo,
  peerName,
  initial,
  statusText,
  micMuted,
  onExpand,
  onToggleMic,
  onEnd,
}: CallMiniBarProps) {
  if (isVideo) {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            hapticLight();
            onExpand();
          }}
          aria-label="Expand"
          className="absolute inset-0 z-10 h-full w-full"
        >
          <span className="sr-only">Expand</span>
        </button>
        <span className="tabular-nums pointer-events-none absolute right-1.5 bottom-1.5 left-1.5 z-20 truncate rounded-full bg-canvas-deep/75 px-2 py-0.5 text-center text-[10px] font-medium text-ink">
          {statusText}
        </span>
      </>
    );
  }

  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
          {initial}
        </div>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-ink">{peerName}</p>
          <p className="tabular-nums text-[10px] text-ink-muted">{statusText}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleMic}
          aria-label={micMuted ? "Unmute" : "Mute"}
          className={`flex h-8 w-8 items-center justify-center rounded-full transition active:scale-95 ${
            micMuted ? "bg-white text-canvas" : "bg-glass text-ink"
          }`}
        >
          {micMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => {
            hapticLight();
            onExpand();
          }}
          aria-label="Expand"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-glass text-ink transition active:scale-95"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onEnd}
          aria-label="End call"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-danger text-white transition active:scale-95"
        >
          <PhoneOff className="h-3.5 w-3.5" />
        </button>
      </div>
    </>
  );
}
