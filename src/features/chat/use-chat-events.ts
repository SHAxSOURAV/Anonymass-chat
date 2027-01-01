import { useCallback, useRef } from "react";
import {
  hapticError,
  hapticReceive,
  hapticSelection,
  hapticSuccess,
} from "../../shared/feedback/haptics";
import {
  soundDelivered,
  soundError,
  soundPartnerJoined,
  soundReceive,
  soundSeen,
  soundTypingStart,
} from "../../shared/feedback/sounds";
import { updateRoomSessionMeta } from "../../shared/session-store";
import type { ChatMessage, Participant } from "../../shared/types";
import type { CallSignalEvent } from "../calls/types";
import type { ParticipantTelemetry } from "../presence/collect-telemetry";
import type { ServerWsEvent } from "./types";

interface UseChatEventsOptions {
  roomCode: string;
  selfParticipantId: string;
  partnerTyping: boolean;
  showJumpRef: React.RefObject<boolean>;
  setPartner: (p: Participant | null) => void;
  setPendingNewCount: React.Dispatch<React.SetStateAction<number>>;
  onIncomingMessage: (msg: ChatMessage) => Promise<void>;
  onReaction: (messageId: string, participantId: string, reaction: string | null) => void;
  onAck: (
    clientId: string,
    messageId: string,
    createdAt: string,
    deliveredAt?: string | null,
  ) => void;
  onReceipt: (readerId: string, status: "delivered" | "seen", timestamp: string) => void;
  onMarkTextFailed: (clientId: string) => void;
  onPartnerTyping: (isTyping: boolean) => void;
  onTelemetrySnapshot: (items: Record<string, ParticipantTelemetry>) => void;
  onPartnerTelemetry: (participantId: string, data: ParticipantTelemetry) => void;
  onReinviteAccepted: (matched: boolean, partner: Participant) => void;
  onE2eePubkey: (pubkey: string) => void;
  onE2eeKeyShare: (payload: { pubkey: string; iv: string; wrapped: string; epoch: number }) => void;
  onCallSignal: (event: CallSignalEvent) => void;
  onPong: (ts: number | null) => void;
  sendEvent: (payload: Record<string, unknown>) => boolean;
  onNotify: (msg: string) => void;
}

export function useChatEvents(opts: UseChatEventsOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  return useCallback((event: ServerWsEvent) => {
    const o = optsRef.current;
    switch (event.type) {
      case "room.snapshot":
        o.setPartner(event.partner);
        if (event.partner) {
          updateRoomSessionMeta(o.roomCode, { partner_name: event.partner.display_name });
        }
        break;
      case "partner.joined":
        o.setPartner(event.partner);
        updateRoomSessionMeta(o.roomCode, { partner_name: event.partner.display_name });
        hapticSuccess();
        soundPartnerJoined();
        o.onNotify(`${event.partner.display_name} joined`);
        break;
      case "reinvite.accepted":
        o.setPartner(event.partner);
        updateRoomSessionMeta(o.roomCode, { partner_name: event.partner.display_name });
        hapticSuccess();
        soundPartnerJoined();
        o.onReinviteAccepted(event.matched, event.partner);
        o.onNotify(event.matched ? "Restored" : "Joined");
        break;
      case "e2ee.pubkey":
        o.onE2eePubkey(event.pubkey);
        break;
      case "e2ee.key_share":
        o.onE2eeKeyShare(event);
        break;
      case "presence.update":
        if (event.participant.participant_id !== o.selfParticipantId) {
          o.setPartner(event.participant);
        }
        break;
      case "typing.update":
        if (event.participant_id !== o.selfParticipantId) {
          if (event.is_typing && !o.partnerTyping && document.visibilityState === "visible") {
            soundTypingStart();
          }
          o.onPartnerTyping(event.is_typing);
        }
        break;
      case "message.new":
        void o.onIncomingMessage(event.message);
        if (event.message.sender_id !== o.selfParticipantId) {
          o.onPartnerTyping(false);
          const isBg = document.visibilityState !== "visible" || !document.hasFocus();
          hapticReceive(isBg);
          soundReceive(isBg);
          if (o.showJumpRef.current) o.setPendingNewCount((c) => c + 1);
          if (!isBg) o.sendEvent({ type: "message.seen" });
        }
        break;
      case "message.reaction":
        o.onReaction(event.message_id, event.participant_id, event.reaction);
        break;
      case "message.ack":
        o.onAck(event.client_id, event.message_id, event.created_at, event.delivered_at);
        break;
      case "message.receipt":
        o.onReceipt(event.reader_id, event.status, event.timestamp);
        if (event.reader_id !== o.selfParticipantId) {
          if (event.status === "delivered") soundDelivered();
          else {
            hapticSelection();
            soundSeen();
          }
        }
        break;
      case "error":
        if (event.client_id) o.onMarkTextFailed(event.client_id);
        hapticError();
        soundError();
        o.onNotify(event.detail);
        break;
      case "telemetry.snapshot":
        o.onTelemetrySnapshot(event.items);
        break;
      case "telemetry.update":
        o.onPartnerTelemetry(event.participant_id, event.telemetry);
        break;
      case "pong":
        o.onPong(event.ts);
        break;
      case "call.invite":
      case "call.delivery":
      case "call.ringing":
      case "call.accept":
      case "call.reject":
      case "call.offer":
      case "call.answer":
      case "call.ice":
      case "call.end":
        o.onCallSignal(event);
        break;
    }
  }, []);
}
