import { Download, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useState } from "react";
import { hapticLight } from "../../shared/feedback/haptics";
import type { MediaPreviewTarget } from "../../shared/types";
import { triggerDownload } from "./media-helpers";

interface LightboxModalProps {
  target: MediaPreviewTarget | null;
  onClose: () => void;
}

export function LightboxModal({ target, onClose }: LightboxModalProps) {
  const [zoomed, setZoomed] = useState(false);
  const [prevUrl, setPrevUrl] = useState<string | null>(target?.url ?? null);
  if ((target?.url ?? null) !== prevUrl) {
    setPrevUrl(target?.url ?? null);
    setZoomed(false);
  }

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, onClose]);

  if (!target) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="animate-modal-in fixed inset-0 z-50 flex flex-col bg-canvas-deep/95 backdrop-blur-xl"
    >
      <div className="flex items-center justify-end gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2">
        <button
          type="button"
          onClick={() => {
            hapticLight();
            triggerDownload(target.downloadUrl, target.filename);
          }}
          aria-label="Download"
          title="Download"
          className="glass-strong flex h-10 w-10 items-center justify-center rounded-full text-ink transition active:scale-95"
        >
          <Download className="h-5 w-5" />
        </button>
        <button
          type="button"
          onClick={() => {
            hapticLight();
            setZoomed((prev) => !prev);
          }}
          aria-label={zoomed ? "Zoom out" : "Zoom in"}
          className="glass-strong flex h-10 w-10 items-center justify-center rounded-full text-ink transition active:scale-95"
        >
          {zoomed ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={() => {
            hapticLight();
            onClose();
          }}
          aria-label="Close viewer"
          className="glass-strong flex h-10 w-10 items-center justify-center rounded-full text-ink transition active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {target.type === "video" ? (
        <div className="flex flex-1 items-center justify-center overflow-auto p-3">
          <video
            src={target.url}
            controls
            autoPlay
            playsInline
            className={`max-h-full max-w-full rounded-xl bg-canvas-deep object-contain transition-transform duration-200 ${
              zoomed ? "scale-150" : "scale-100"
            }`}
          >
            <track kind="captions" />
          </video>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setZoomed((prev) => !prev)}
          className="flex flex-1 items-center justify-center overflow-auto p-3"
        >
          <img
            src={target.url}
            alt="Full screen preview"
            className={`max-h-full max-w-full rounded-xl object-contain transition-transform duration-200 ${
              zoomed ? "scale-175 cursor-zoom-out" : "scale-100 cursor-zoom-in"
            }`}
          />
        </button>
      )}
    </div>
  );
}
