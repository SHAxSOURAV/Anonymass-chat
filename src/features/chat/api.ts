import { apiRequest } from "../../shared/api-client";
import type { MessageHistoryResponse } from "./types";

export function fetchRoomMessages(params: {
  roomCode: string;
  before?: string;
  after?: string;
  limit?: number;
}): Promise<MessageHistoryResponse> {
  const query = new URLSearchParams();
  if (params.before) query.set("before", params.before);
  if (params.after) query.set("after", params.after);
  if (params.limit) query.set("limit", String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest<MessageHistoryResponse>(
    `/api/v1/rooms/${encodeURIComponent(params.roomCode)}/messages${suffix}`,
  );
}
