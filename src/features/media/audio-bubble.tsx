import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resolveMediaUrl } from "../../shared/config";
import { hapticLight, hapticSelection } from "../../shared/feedback/haptics";
import type { ChatMessage } from "../../shared/types";
import { formatDuration } from "./media-helpers";

const SPEEDS = [1, 1.5, 2] as const;

interface AudioBubbleProps {
  message: ChatMessage;
  isOwn: boolean;
  onRetry?: () => void;
}

export function AudioBubble({ message, isOwn, onRetry }: AudioBubbleProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const src = message.localPreviewUrl ?? (message.media ? resolveMediaUrl(message.media.url) : "");
  const isUploading = message.localStatus === "sending";
  const isFailed = message.localStatus === "failed";
  const duration = message.media?.duration_seconds ?? 0;
  const rawBars =
    message.media?.waveform && message.media.waveform.length > 0
      ? message.media.waveform
      : Array.from({ length: 28 }, (_, i) => 22 + ((i * 37) % 58));
  const slicedBars = rawBars.slice(0, 32);
  const barItems = slicedBars.map((level, pos) => ({
    id: `w${pos}_${level}_${slicedBars.length}`,
    pos,
    level,
    pct: (pos / slicedBars.length) * 100,
  }));

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = SPEEDS[speedIdx];
  }, [speedIdx]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || isUploading) return;
    hapticLight();
    if (el.paused) {
      void el
        .play()
        .then(() => setPlaying(true))
        .catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const handleScrub = (index: number) => {
    const el = audioRef.current;
    const total = el?.duration && Number.isFinite(el.duration) ? el.duration : duration;
    if (!el || !total) return;
    hapticSelection();
    el.currentTime = (index / slicedBars.length) * total;
    setProgress((index / slicedBars.length) * 100);
  };

  return (
    <div
      className={`flex w-[240px] items-center gap-2.5 rounded-2xl px-3 py-2.5 ${
        isOwn ? "bg-accent text-white" : "glass-surface text-ink"
      }`}
    >
      {src && (
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const total = el.duration && Number.isFinite(el.duration) ? el.duration : duration;
            setCurrentTime(el.currentTime);
            setProgress(total ? Math.min(100, (el.currentTime / total) * 100) : 0);
          }}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
            setCurrentTime(0);
          }}
        >
          <track kind="captions" />
        </audio>
      )}

      {isFailed ? (
        <button
          type="button"
          onClick={onRetry}
          className="h-9 shrink-0 rounded-full bg-danger/20 px-3 text-xs font-semibold text-danger"
        >
          Retry
        </button>
      ) : (
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? "Pause" : "Play"}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 ${
            isOwn ? "bg-white/20 text-white" : "bg-accent-soft text-accent"
          }`}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
        </button>
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex h-6 items-center gap-[2px]">
          {barItems.map((bar) => {
            const active = bar.pct <= progress;
            return (
              <button
                key={bar.id}
                type="button"
                aria-label="Seek"
                onClick={() => handleScrub(bar.pos)}
                className={`w-[3px] flex-1 rounded-full transition-opacity ${
                  isOwn ? "bg-white" : "bg-accent"
                } ${active ? "opacity-100" : "opacity-35"}`}
                style={{ height: `${Math.max(18, Math.min(100, bar.level))}%` }}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between text-[10px] opacity-80">
          <span className="tabular-nums">
            {isUploading
              ? `${message.localProgress ?? 0}%`
              : formatDuration(playing ? currentTime : duration)}
          </span>
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              setSpeedIdx((i) => (i + 1) % SPEEDS.length);
            }}
            className="tabular-nums rounded px-1 font-semibold"
          >
            {SPEEDS[speedIdx]}x
          </button>
        </div>
      </div>
    </div>
  );
}
