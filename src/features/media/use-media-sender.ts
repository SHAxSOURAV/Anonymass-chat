import { useCallback, useRef } from "react";
import type { ChatMessage, ReplyRef, StoredRoomSession } from "../../shared/types";
import { uploadRoomPhoto } from "./api";
import { inspectMediaFile, isVideoFile, resolveFileMime } from "./media-helpers";
import { uploadRoomMediaDirect } from "./multipart-upload";
import type { RecordedVoiceNote } from "./voice-recorder";

interface QueuedMediaUpload {
  clientId: string;
  file: File;
  mediaType: "image" | "video" | "audio";
  mimeType: string;
  width: number;
  height: number;
  durationSeconds: number | null;
  waveform: number[] | null;
  replyTo: ReplyRef | null;
  previewUrl: string;
}

const MAX_CONCURRENT_UPLOADS = 2;
const MAX_MULTI_PICK = 5;

function makeMediaClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `m-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

interface UseMediaSenderOptions {
  session: StoredRoomSession;
  onAddOptimistic: (msg: ChatMessage) => void;
  onUpdateProgress: (clientId: string, percent: number) => void;
  onMarkFailed: (clientId: string) => void;
  onMarkSending: (clientId: string) => void;
  onRemoveMessage: (clientId: string) => void;
  onComplete: (msg: ChatMessage) => void;
  onNotify: (msg: string) => void;
}

export function useMediaSender({
  session,
  onAddOptimistic,
  onUpdateProgress,
  onMarkFailed,
  onMarkSending,
  onRemoveMessage,
  onComplete,
  onNotify,
}: UseMediaSenderOptions) {
  const failedUploadsRef = useRef<Map<string, QueuedMediaUpload>>(new Map());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const queueRef = useRef<QueuedMediaUpload[]>([]);
  const activeCountRef = useRef(0);

  const runUpload = useCallback(
    async (payload: QueuedMediaUpload) => {
      const controller = new AbortController();
      abortControllersRef.current.set(payload.clientId, controller);
      try {
        const saved = await uploadRoomMediaDirect({
          roomCode: session.room_code,
          clientId: payload.clientId,
          file: payload.file,
          mediaType: payload.mediaType,
          mimeType: payload.mimeType,
          width: payload.width,
          height: payload.height,
          durationSeconds: payload.durationSeconds,
          waveform: payload.waveform,
          replyTo: payload.replyTo ? { ...payload.replyTo } : null,
          signal: controller.signal,
          onProgress: (pct) => onUpdateProgress(payload.clientId, pct),
        });
        failedUploadsRef.current.delete(payload.clientId);
        onComplete(saved);
      } catch (directErr) {
        if (controller.signal.aborted) {
          onRemoveMessage(payload.clientId);
          return;
        }
        const msg = directErr instanceof Error ? directErr.message : "";
        if (payload.mediaType === "image" && msg.toLowerCase().includes("s3/r2")) {
          try {
            const saved = await uploadRoomPhoto({
              roomCode: session.room_code,
              clientId: payload.clientId,
              blob: payload.file,
              filename: payload.file.name || "photo.jpg",
            });
            failedUploadsRef.current.delete(payload.clientId);
            onComplete(saved);
            return;
          } catch (fallbackErr) {
            onNotify(fallbackErr instanceof Error ? fallbackErr.message : "Upload failed");
          }
        } else {
          onNotify(msg || "Upload failed");
        }
        failedUploadsRef.current.set(payload.clientId, payload);
        onMarkFailed(payload.clientId);
      } finally {
        abortControllersRef.current.delete(payload.clientId);
      }
    },
    [onComplete, onMarkFailed, onNotify, onRemoveMessage, onUpdateProgress, session.room_code],
  );

  const pumpQueue = useCallback(() => {
    while (activeCountRef.current < MAX_CONCURRENT_UPLOADS && queueRef.current.length > 0) {
      const next = queueRef.current.shift();
      if (!next) break;
      activeCountRef.current += 1;
      void runUpload(next).finally(() => {
        activeCountRef.current -= 1;
        pumpQueue();
      });
    }
  }, [runUpload]);

  const enqueuePayload = useCallback(
    (payload: QueuedMediaUpload) => {
      const optimistic: ChatMessage = {
        message_id: payload.clientId,
        client_id: payload.clientId,
        room_code: session.room_code,
        sender_id: session.participant_id,
        sender_name: session.display_name,
        type: payload.mediaType,
        text: null,
        reply_to: payload.replyTo,
        media: {
          url: payload.previewUrl,
          storage_key: "",
          width: payload.width,
          height: payload.height,
          mime_type: payload.mimeType,
          size_bytes: payload.file.size,
          duration_seconds: payload.durationSeconds,
          waveform: payload.waveform,
        },
        created_at: new Date().toISOString(),
        localStatus: "sending",
        localProgress: 0,
        localPreviewUrl: payload.previewUrl,
      };
      onAddOptimistic(optimistic);
      queueRef.current.push(payload);
      pumpQueue();
    },
    [onAddOptimistic, pumpQueue, session.display_name, session.participant_id, session.room_code],
  );

  const sendMediaFiles = useCallback(
    async (files: File[], replyTo: ReplyRef | null = null) => {
      const batch = files.slice(0, MAX_MULTI_PICK);
      if (files.length > MAX_MULTI_PICK) {
        onNotify(`Max ${MAX_MULTI_PICK} files`);
      }
      for (const file of batch) {
        const mediaType: "image" | "video" = isVideoFile(file) ? "video" : "image";
        try {
          const dims = await inspectMediaFile(file, mediaType);
          const mimeType = resolveFileMime(file, mediaType);
          enqueuePayload({
            clientId: makeMediaClientId(),
            file,
            mediaType,
            mimeType,
            width: dims.width,
            height: dims.height,
            durationSeconds: dims.durationSeconds,
            waveform: null,
            replyTo,
            previewUrl: URL.createObjectURL(file),
          });
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Invalid file");
        }
      }
    },
    [enqueuePayload, onNotify],
  );

  const sendVoiceNote = useCallback(
    (note: RecordedVoiceNote, replyTo: ReplyRef | null = null) => {
      enqueuePayload({
        clientId: makeMediaClientId(),
        file: note.file,
        mediaType: "audio",
        mimeType: note.file.type || "audio/webm",
        width: 0,
        height: 0,
        durationSeconds: note.durationSeconds,
        waveform: note.waveform,
        replyTo,
        previewUrl: URL.createObjectURL(note.file),
      });
    },
    [enqueuePayload],
  );

  const cancelMedia = useCallback(
    (clientId: string) => {
      queueRef.current = queueRef.current.filter((item) => item.clientId !== clientId);
      const controller = abortControllersRef.current.get(clientId);
      if (controller) {
        controller.abort();
      } else {
        onRemoveMessage(clientId);
      }
    },
    [onRemoveMessage],
  );

  const retryMedia = useCallback(
    (clientId: string) => {
      const payload = failedUploadsRef.current.get(clientId);
      if (!payload) return;
      onMarkSending(clientId);
      queueRef.current.push(payload);
      pumpQueue();
    },
    [onMarkSending, pumpQueue],
  );

  return { sendMediaFiles, sendVoiceNote, cancelMedia, retryMedia };
}
