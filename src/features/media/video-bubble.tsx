import { Play, X } from "lucide-react";
import { resolveMediaUrl } from "../../shared/config";
import type { ChatMessage, MediaPreviewTarget } from "../../shared/types";
import { formatDuration, formatFileSize } from "./media-helpers";

interface VideoBubbleProps {
  message: ChatMessage;
  onOpen: (target: MediaPreviewTarget) => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

export function VideoBubble({ message, onOpen, onRetry, onCancel }: VideoBubbleProps) {
  const src = message.localPreviewUrl ?? (message.media ? resolveMediaUrl(message.media.url) : "");
  const downloadUrl = message.media?.download_url ?? src;
  const isUploading = message.localStatus === "sending";
  const isFailed = message.localStatus === "failed";
  const progress = Math.max(0, Math.min(100, message.localProgress ?? 0));
  const durationLabel = formatDuration(message.media?.duration_seconds);
  const sizeLabel = message.media ? formatFileSize(message.media.size_bytes) : "";
  const width = message.media?.width || 16;
  const height = message.media?.height || 9;
  const aspectRatio = `${Math.max(1, width)} / ${Math.max(1, height)}`;
  const ext = message.media?.storage_key?.split(".").pop() || "mp4";

  return (
    <div
      className="relative w-[238px] overflow-hidden rounded-2xl border border-glass-border bg-canvas-elevated"
      style={{ aspectRatio, minHeight: 136, maxHeight: 300 }}
    >
      {src && (
        <video
          src={src}
          preload="metadata"
          muted
          playsInline
          className={`pointer-events-none h-full w-full select-none object-cover transition duration-200 ${
            isUploading ? "opacity-60" : "opacity-100"
          }`}
        />
      )}

      {!isUploading && !isFailed && (
        <button
          type="button"
          onClick={() =>
            onOpen({
              url: src,
              downloadUrl,
              type: "video",
              filename: `duochat-${message.message_id}.${ext}`,
            })
          }
          aria-label="Play video"
          className="absolute inset-0 flex items-center justify-center bg-canvas-deep/25 transition active:bg-canvas-deep/40"
        >
          <span className="glass-strong flex h-12 w-12 items-center justify-center rounded-full text-white shadow-lg">
            <Play className="h-5 w-5 translate-x-0.5 fill-white" />
          </span>
        </button>
      )}

      {durationLabel && !isUploading && (
        <span className="tabular-nums pointer-events-none absolute right-2 bottom-2 rounded-full bg-canvas-deep/75 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
          {durationLabel}
        </span>
      )}

      {isUploading && (
        <>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel upload"
              className="absolute top-2 right-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-canvas-deep/75 text-white transition active:scale-95"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-canvas-deep/55 px-4">
            <span className="tabular-nums text-xs font-semibold text-white">{progress}%</span>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-150"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
            {sizeLabel && (
              <span className="tabular-nums text-[10px] text-ink-muted">{sizeLabel}</span>
            )}
          </div>
        </>
      )}

      {isFailed && (
        <button
          type="button"
          onClick={onRetry}
          className="absolute inset-0 flex items-center justify-center bg-canvas/75 text-xs font-semibold text-danger"
        >
          Retry
        </button>
      )}
    </div>
  );
}
