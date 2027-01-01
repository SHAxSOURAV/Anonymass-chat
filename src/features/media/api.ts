import { parseApiError } from "../../shared/api-error";
import { buildApiUrl } from "../../shared/config";
import type { ChatMessage } from "../../shared/types";

export async function uploadRoomPhoto(params: {
  roomCode: string;
  clientId: string;
  blob: Blob;
  filename: string;
}): Promise<ChatMessage> {
  const form = new FormData();
  form.append("file", params.blob, params.filename);
  form.append("client_id", params.clientId);

  const response = await fetch(
    buildApiUrl(`/api/v1/rooms/${encodeURIComponent(params.roomCode)}/media`),
    {
      method: "POST",
      credentials: "include",
      body: form,
    },
  );

  if (!response.ok) {
    throw await parseApiError(response);
  }
  return (await response.json()) as ChatMessage;
}
