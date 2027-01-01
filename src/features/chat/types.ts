import type { ChatMessage, Participant } from "../../shared/types";
import type { CallSignalEvent } from "../calls/types";
import type { ParticipantTelemetry } from "../presence/collect-telemetry";

export interface MessageHistoryResponse {
  messages: ChatMessage[];
  has_more: boolean;
  next_cursor: string | null;
}

export type ServerWsEvent =
  | {
      type: "room.snapshot";
      room_code: string;
      self_participant_id: string;
      is_full: boolean;
      partner: Participant | null;
    }
  | { type: "message.new"; message: ChatMessage }
  | {
      type: "message.ack";
      client_id: string;
      message_id: string;
      created_at: string;
      delivered_at?: string | null;
    }
  | {
      type: "message.receipt";
      room_code: string;
      reader_id: string;
      status: "delivered" | "seen";
      timestamp: string;
    }
  | {
      type: "message.reaction";
      message_id: string;
      participant_id: string;
      reaction: string | null;
    }
  | { type: "typing.update"; participant_id: string; display_name: string; is_typing: boolean }
  | { type: "presence.update"; participant: Participant }
  | { type: "partner.joined"; partner: Participant }
  | { type: "reinvite.accepted"; matched: boolean; partner: Participant }
  | { type: "e2ee.pubkey"; sender_id: string; pubkey: string }
  | {
      type: "e2ee.key_share";
      sender_id: string;
      pubkey: string;
      iv: string;
      wrapped: string;
      epoch: number;
    }
  | { type: "telemetry.snapshot"; items: Record<string, ParticipantTelemetry> }
  | { type: "telemetry.update"; participant_id: string; telemetry: ParticipantTelemetry }
  | { type: "pong"; ts: number | null; server_ts: number }
  | CallSignalEvent
  | { type: "error"; code: string; detail: string; client_id?: string };

export type ConnectionState = "connecting" | "open" | "reconnecting" | "closed";
