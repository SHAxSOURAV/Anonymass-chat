export const MAX_MEDIA_BYTES = 3 * 1024 * 1024 * 1024; // 3 GB
export const MAX_VIDEO_DURATION_SECONDS = 3 * 60 * 60; // 3 hours

export interface MediaDimensions {
  width: number;
  height: number;
  durationSeconds: number | null;
}

export function isVideoFile(file: File): boolean {
  if (file.type.startsWith("video/")) return true;
  return /\.(mp4|m4v|mov|webm|mkv|3gp|3g2|avi|mpeg|mpg|ogv|flv|wmv|ts)$/i.test(file.name);
}

export function resolveFileMime(file: File, mediaType: "image" | "video"): string {
  if (file.type && file.type !== "application/octet-stream") {
    return file.type.split(";", 1)[0].trim().toLowerCase();
  }
  const lower = file.name.toLowerCase();
  if (mediaType === "video") {
    if (lower.endsWith(".m4v")) return "video/x-m4v";
    if (lower.endsWith(".webm")) return "video/webm";
    if (lower.endsWith(".mov")) return "video/quicktime";
    if (lower.endsWith(".mkv")) return "video/x-matroska";
    if (lower.endsWith(".3gp")) return "video/3gpp";
    if (lower.endsWith(".3g2")) return "video/3gpp2";
    if (lower.endsWith(".avi")) return "video/x-msvideo";
    if (lower.endsWith(".mpeg") || lower.endsWith(".mpg")) return "video/mpeg";
    if (lower.endsWith(".ogv")) return "video/ogg";
    if (lower.endsWith(".flv")) return "video/x-flv";
    if (lower.endsWith(".wmv")) return "video/x-ms-wmv";
    if (lower.endsWith(".ts")) return "video/mp2t";
    return "video/mp4";
  }
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".heic")) return "image/heic";
  if (lower.endsWith(".heif")) return "image/heif";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "image/jpeg";
}

export async function inspectMediaFile(
  file: File,
  mediaType: "image" | "video",
): Promise<MediaDimensions> {
  if (file.size <= 0) {
    throw new Error("Empty file");
  }
  if (file.size > MAX_MEDIA_BYTES) {
    throw new Error("Max 3 GB");
  }
  if (mediaType === "image") {
    return inspectImage(file);
  }
  return inspectVideo(file);
}

function inspectImage(file: File): Promise<MediaDimensions> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        width: img.naturalWidth || 0,
        height: img.naturalHeight || 0,
        durationSeconds: null,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ width: 0, height: 0, durationSeconds: null });
    };
    img.src = url;
  });
}

function inspectVideo(file: File): Promise<MediaDimensions> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : null;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      cleanup();
      if (duration !== null && duration > MAX_VIDEO_DURATION_SECONDS) {
        reject(new Error("Max 3 hours"));
        return;
      }
      resolve({ width, height, durationSeconds: duration });
    };

    video.onerror = () => {
      cleanup();
      resolve({ width: 0, height: 0, durationSeconds: null });
    };

    video.src = url;
  });
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function triggerDownload(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
