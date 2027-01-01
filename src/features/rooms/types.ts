import type { Participant } from "../../shared/types";

export interface RoomInfoResponse {
  room_code: string;
  participant_count: number;
  is_full: boolean;
  created_at: string;
}

export interface RoomSessionResponse {
  room_code: string;
  participant_id: string;
  display_name: string;
  role: "creator" | "guest";
  is_full: boolean;
  has_lock: boolean;
  partner: Participant | null;
}

export interface RoomUnlockResponse {
  unlocked: boolean;
}

export interface RoomResetResponse {
  deleted: boolean;
  deleted_messages: number;
}

export interface RoomUnreadResponse {
  total_unread: number;
  counts: Record<string, number>;
}

export interface ReinviteCreateResponse {
  room_code: string;
  token: string;
  expires_at: string;
}

export interface ReinviteAcceptResponse extends RoomSessionResponse {
  matched_previous: boolean;
  history_restored: boolean;
}
