import { apiRequest } from "../../shared/api-client";
import type { ChatMessage } from "../../shared/types";

interface PartUrlItem {
  part_number: number;
  url: string;
}

interface MultipartInitResponse {
  mode: "single" | "multipart";
  storage_key: string;
  upload_id: string | null;
  part_size: number;
  total_parts: number;
  upload_url: string | null;
  part_urls: PartUrlItem[];
}

interface CompletedPart {
  part_number: number;
  etag: string;
}

const CONCURRENCY = 3;
const MAX_PART_RETRIES = 3;

function putBlobWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    if (contentType) {
      xhr.setRequestHeader("Content-Type", contentType);
    }
    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded);
      }
    };
    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.getResponseHeader("ETag") ?? "");
      } else {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("CORS or network error"));
    };
    xhr.onabort = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Cancelled"));
    };
    xhr.send(body);
  });
}

async function uploadPartWithRetry(
  url: string,
  chunk: Blob,
  onChunkProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_PART_RETRIES; attempt += 1) {
    if (signal?.aborted) throw new Error("Cancelled");
    try {
      const etag = await putBlobWithProgress(url, chunk, null, onChunkProgress, signal);
      if (!etag) {
        throw new Error("Missing ETag");
      }
      return etag;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      onChunkProgress(0);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Part upload failed");
}

export async function uploadRoomMediaDirect(params: {
  roomCode: string;
  clientId: string;
  file: File;
  mediaType: "image" | "video" | "audio";
  mimeType: string;
  width: number;
  height: number;
  durationSeconds: number | null;
  waveform?: number[] | null;
  replyTo?: Record<string, unknown> | null;
  signal?: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<ChatMessage> {
  const base = `/api/v1/rooms/${encodeURIComponent(params.roomCode)}/media/multipart`;
  const init = await apiRequest<MultipartInitResponse>(`${base}/init`, {
    method: "POST",
    body: {
      client_id: params.clientId,
      media_type: params.mediaType,
      mime_type: params.mimeType,
      size_bytes: params.file.size,
      width: params.width,
      height: params.height,
      duration_seconds: params.durationSeconds,
    },
  });

  const parts: CompletedPart[] = [];
  try {
    if (init.mode === "single" && init.upload_url) {
      await putBlobWithProgress(
        init.upload_url,
        params.file,
        params.mimeType,
        (loaded) => {
          params.onProgress(Math.min(99, Math.round((loaded / params.file.size) * 100)));
        },
        params.signal,
      );
    } else {
      const uploadedByPart = new Map<number, number>();
      const reportTotal = () => {
        let sum = 0;
        for (const value of uploadedByPart.values()) sum += value;
        params.onProgress(Math.min(99, Math.round((sum / params.file.size) * 100)));
      };

      let cursor = 0;
      const workers = Array.from({ length: Math.min(CONCURRENCY, init.part_urls.length) }, () =>
        (async () => {
          while (cursor < init.part_urls.length) {
            if (params.signal?.aborted) throw new Error("Cancelled");
            const idx = cursor;
            cursor += 1;
            const item = init.part_urls[idx];
            const start = (item.part_number - 1) * init.part_size;
            const end = Math.min(params.file.size, start + init.part_size);
            const chunk = params.file.slice(start, end);
            const etag = await uploadPartWithRetry(
              item.url,
              chunk,
              (loaded) => {
                uploadedByPart.set(item.part_number, loaded);
                reportTotal();
              },
              params.signal,
            );
            uploadedByPart.set(item.part_number, chunk.size);
            reportTotal();
            parts.push({ part_number: item.part_number, etag });
          }
        })(),
      );
      await Promise.all(workers);
    }

    const message = await apiRequest<ChatMessage>(`${base}/complete`, {
      method: "POST",
      body: {
        client_id: params.clientId,
        storage_key: init.storage_key,
        upload_id: init.upload_id,
        media_type: params.mediaType,
        mime_type: params.mimeType,
        size_bytes: params.file.size,
        width: params.width,
        height: params.height,
        duration_seconds: params.durationSeconds,
        waveform: params.waveform ?? null,
        reply_to: params.replyTo ?? null,
        parts,
      },
    });
    params.onProgress(100);
    return message;
  } catch (err) {
    if (init.upload_id) {
      void apiRequest(`${base}/abort`, {
        method: "POST",
        body: { storage_key: init.storage_key, upload_id: init.upload_id },
      }).catch(() => {});
    }
    throw err;
  }
}
