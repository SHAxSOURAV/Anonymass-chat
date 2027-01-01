import type { ChatMessage } from "../../shared/types";

export interface QueuedText {
  clientId: string;
  text: string;
}

export interface FailedUpload {
  blob: Blob;
  filename: string;
  previewUrl: string;
  width: number;
  height: number;
}

export function makeClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cli_${crypto.randomUUID()}`;
  }
  return `cli_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byClient = new Map<string, ChatMessage>();
  for (const msg of existing) {
    byClient.set(msg.client_id, msg);
  }
  for (const msg of incoming) {
    const prev = byClient.get(msg.client_id);
    if (prev?.localPreviewUrl && msg.media?.url) {
      URL.revokeObjectURL(prev.localPreviewUrl);
    }
    byClient.set(msg.client_id, {
      ...msg,
      localStatus: "sent",
      localPreviewUrl: undefined,
    });
  }
  return Array.from(byClient.values()).sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
}
