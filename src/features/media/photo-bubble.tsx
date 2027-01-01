import { X } from "lucide-react";
import { useState } from "react";
import { resolveMediaUrl } from "../../shared/config";
import type { ChatMessage, MediaPreviewTarget } from "../../shared/types";

interface PhotoBubbleProps {
  message: ChatMessage;
  onOpen: (target: MediaPreviewTarget) => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

export function PhotoBubble({ message, onOpen, onRetry, onCancel }: PhotoBubbleProps) {
  const [loaded, setLoaded] = useState(false);
  const src = message.localPreviewUrl ?? (message.media ? resolveMediaUrl(message.media.url) : "");
  const downloadUrl = message.media?.download_url ?? src;
  const isUploading = message.localStatus === "sending";
  const isFailed = message.localStatus === "failed";
  const progress = Math.max(0, Math.min(100, message.localProgress ?? 0));
  const width = message.media?.width || 3;
  const height = message.media?.height || 4;
  const aspectRatio = `${Math.max(1, width)} / ${Math.max(1, height)}`;
  const ext = message.media?.storage_key?.split(".").pop() || "jpg";

  return (
    <div
      className="relative w-[228px] overflow-hidden rounded-2xl border border-glass-border bg-canvas-elevated"
      style={{ aspectRatio, maxHeight: 300 }}
    >
      {(!loaded || isUploading) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden bg-glass"
        >
          <div className="animate-shimmer h-full w-full bg-gradient-to-r from-transparent via-white/15 to-transparent" />
        </div>
      )}

      {src && (
        <button
          type="button"
          onClick={() => {
            if (isFailed && onRetry) {
              onRetry();
              return;
            }
            if (!isUploading) {
              onOpen({
                url: src,
                downloadUrl,
                type: "image",
                filename: `duochat-${message.message_id}.${ext}`,
              });
            }
          }}
          className="block h-full w-full cursor-pointer"
        >
          <img
            src={src}
            alt="Shared attachment"
            draggable={false}
            onLoad={() => setLoaded(true)}
            className={`h-full w-full select-none object-cover transition duration-300 [-webkit-user-drag:none] ${
              isUploading
                ? "scale-[1.03] opacity-70 blur-[3px]"
                : loaded
                  ? "opacity-100"
                  : "opacity-0"
            }`}
          />
        </button>
      )}

      {isUploading && (
        <>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel upload"
              className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-canvas-deep/75 text-white transition active:scale-95"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-canvas-deep/65 px-3 py-1.5">
            <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-150"
                style={{ width: `${Math.max(5, progress)}%` }}
              />
            </div>
          </div>
        </>
      )}

      {isFailed && (
        <button
          type="button"
          onClick={onRetry}
          className="absolute inset-0 flex items-center justify-center bg-canvas/70 text-xs font-semibold text-danger"
        >
          Retry
        </button>
      )}
    </div>
  );
}
