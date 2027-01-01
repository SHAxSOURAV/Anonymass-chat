export interface Participant {
  participant_id: string;
  display_name: string;
  role: "creator" | "guest";
  is_online: boolean;
  is_visible: boolean;
  has_lock?: boolean;
  last_seen: string;
}

export type ReactionKey = "like" | "love" | "laugh" | "ok";

export interface ReplyRef {
  message_id: string;
  sender_id: string;
  sender_name: string;
  type: "text" | "image" | "video" | "audio" | "call";
  preview: string;
}

export interface CallMeta {
  mode: "audio" | "video";
  status: "missed" | "declined" | "ended";
  duration_seconds: number;
}

export interface MediaPayload {
  url: string;
  storage_key: string;
  width: number;
  height: number;
  mime_type: string;
  size_bytes: number;
  duration_seconds?: number | null;
  waveform?: number[] | null;
  download_url?: string | null;
}

export interface MediaPreviewTarget {
  url: string;
  downloadUrl: string;
  type: "image" | "video";
  filename: string;
}

export interface ChatMessage {
  message_id: string;
  client_id: string;
  room_code: string;
  sender_id: string;
  sender_name: string;
  type: "text" | "image" | "video" | "audio" | "call";
  text: string | null;
  encrypted?: boolean;
  enc_iv?: string | null;
  key_epoch?: number;
  reply_to?: ReplyRef | null;
  reactions?: Record<string, string>;
  media: MediaPayload | null;
  call_meta?: CallMeta | null;
  created_at: string;
  delivered_at?: string | null;
  seen_at?: string | null;
  localStatus?: "sending" | "sent" | "failed";
  localProgress?: number;
  localPreviewUrl?: string;
}

export interface StoredRoomSession {
  room_code: string;
  participant_id: string;
  display_name: string;
  role: "creator" | "guest";
  has_lock?: boolean;
  partner_name?: string;
  last_opened_at?: string;
}
