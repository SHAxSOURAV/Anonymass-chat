import { apiRequest } from "../../shared/api-client";
import type {
  ReinviteAcceptResponse,
  ReinviteCreateResponse,
  RoomInfoResponse,
  RoomResetResponse,
  RoomSessionResponse,
  RoomUnlockResponse,
  RoomUnreadResponse,
} from "./types";

export function createRoom(params: {
  displayName: string;
  saveHistory: boolean;
  password?: string;
}): Promise<RoomSessionResponse> {
  return apiRequest<RoomSessionResponse>("/api/v1/rooms", {
    method: "POST",
    body: {
      display_name: params.displayName,
      save_history: params.saveHistory,
      password: params.saveHistory ? params.password : null,
    },
  });
}

export function fetchRoomInfo(roomCode: string): Promise<RoomInfoResponse> {
  return apiRequest<RoomInfoResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}`);
}

export function joinRoom(params: {
  roomCode: string;
  displayName: string;
  saveHistory: boolean;
  password?: string;
}): Promise<RoomSessionResponse> {
  return apiRequest<RoomSessionResponse>(
    `/api/v1/rooms/${encodeURIComponent(params.roomCode)}/join`,
    {
      method: "POST",
      body: {
        display_name: params.displayName,
        save_history: params.saveHistory,
        password: params.saveHistory ? params.password : null,
      },
    },
  );
}

export function fetchRoomSession(roomCode: string): Promise<RoomSessionResponse> {
  return apiRequest<RoomSessionResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/session`);
}

export function unlockRoom(roomCode: string, password: string): Promise<RoomUnlockResponse> {
  return apiRequest<RoomUnlockResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/unlock`, {
    method: "POST",
    body: { password },
  });
}

export function resetRoom(roomCode: string): Promise<RoomResetResponse> {
  return apiRequest<RoomResetResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/reset`, {
    method: "POST",
  });
}

export function fetchUnreadCounts(roomCodes: string[]): Promise<RoomUnreadResponse> {
  const query = roomCodes.map((c) => c.trim().toUpperCase()).join(",");
  return apiRequest<RoomUnreadResponse>(`/api/v1/rooms/unread?codes=${encodeURIComponent(query)}`);
}

export function createReinvite(roomCode: string): Promise<ReinviteCreateResponse> {
  return apiRequest<ReinviteCreateResponse>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/reinvite`,
    { method: "POST" },
  );
}

export function revokeReinvite(roomCode: string): Promise<{ revoked: boolean }> {
  return apiRequest<{ revoked: boolean }>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/reinvite`,
    { method: "DELETE" },
  );
}

export function acceptReinvite(params: {
  roomCode: string;
  token: string;
  displayName: string;
  saveHistory: boolean;
  password?: string;
}): Promise<ReinviteAcceptResponse> {
  return apiRequest<ReinviteAcceptResponse>(
    `/api/v1/rooms/${encodeURIComponent(params.roomCode)}/reinvite/accept`,
    {
      method: "POST",
      body: {
        token: params.token,
        display_name: params.displayName,
        save_history: params.saveHistory,
        password: params.saveHistory ? params.password : null,
      },
    },
  );
}

export function leaveRoomHistory(roomCode: string): Promise<{ left: boolean }> {
  return apiRequest<{ left: boolean }>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/leave-history`,
    { method: "POST" },
  );
}
