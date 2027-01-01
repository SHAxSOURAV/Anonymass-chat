import { useCallback, useEffect, useRef, useState } from "react";
import { hapticLight } from "../../shared/feedback/haptics";
import { soundSend } from "../../shared/feedback/sounds";
import type {
  MediaPreviewTarget,
  Participant,
  ReactionKey,
  ReplyRef,
  StoredRoomSession,
} from "../../shared/types";
import { CallOverlay } from "../calls/call-overlay";
import { useWebRtcCall } from "../calls/use-webrtc-call";
import { LightboxModal } from "../media/lightbox-modal";
import type { RecordedVoiceNote } from "../media/voice-recorder";
import { usePresence } from "../presence/use-presence";
import { useRoomTelemetry } from "../presence/use-room-telemetry";
import { useReinviteHandshake } from "../rooms/use-reinvite-handshake";
import { buildInviteLink } from "../rooms/use-room-session";
import { ChatComposer } from "./chat-composer";
import { ChatHeader } from "./chat-header";
import { MessageList } from "./message-list";
import { RoomInfoSheet } from "./room-info-sheet";
import { SearchBar } from "./search-bar";
import type { ServerWsEvent } from "./types";
import { useChatEvents } from "./use-chat-events";
import { useChatMessages } from "./use-chat-messages";
import { toReplyRef, useChatSearch } from "./use-chat-search";
import { useChatSocket } from "./use-chat-socket";
import { useSmartScroll } from "./use-smart-scroll";
import { useTypingIndicator } from "./use-typing-indicator";
import { useUnreadMarker } from "./use-unread-marker";

interface ChatScreenProps {
  session: StoredRoomSession;
  initialPartner: Participant | null;
  initialUnreadCount?: number;
  onBack: () => void;
  onNotify: (msg: string) => void;
  onFatalAuth: () => void;
}

export function ChatScreen({
  session,
  initialPartner,
  initialUnreadCount = 0,
  onBack,
  onNotify,
  onFatalAuth,
}: ChatScreenProps) {
  const [partner, setPartner] = useState<Participant | null>(initialPartner);
  const [mediaTarget, setMediaTarget] = useState<MediaPreviewTarget | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const inviteLink = buildInviteLink(session.room_code);

  const eventHandlerRef = useRef<(event: ServerWsEvent) => void>(() => {});
  const reconnectHandlerRef = useRef<() => void>(() => {});
  const showJumpRef = useRef(false);

  const { connectionState, sendEvent, reconnectNow } = useChatSocket({
    roomCode: session.room_code,
    onEvent: useCallback((ev: ServerWsEvent) => eventHandlerRef.current(ev), []),
    onReconnect: useCallback(() => reconnectHandlerRef.current(), []),
    onFatalClose: useCallback(() => onFatalAuth(), [onFatalAuth]),
  });

  const chat = useChatMessages(session, sendEvent, onNotify);
  const typing = useTypingIndicator(sendEvent);
  const telemetry = useRoomTelemetry({
    selfParticipantId: session.participant_id,
    isConnected: connectionState === "open",
    sendEvent,
  });
  const reinvite = useReinviteHandshake({
    roomCode: session.room_code,
    sendEvent,
    onNotify,
    onReloadHistory: chat.loadInitialHistory,
  });
  const call = useWebRtcCall({
    roomCode: session.room_code,
    selfParticipantId: session.participant_id,
    selfDisplayName: session.display_name,
    sendEvent,
    onNotify,
  });

  eventHandlerRef.current = useChatEvents({
    roomCode: session.room_code,
    selfParticipantId: session.participant_id,
    partnerTyping: typing.partnerTyping,
    showJumpRef,
    setPartner,
    setPendingNewCount,
    onIncomingMessage: chat.applyIncomingMessage,
    onReaction: chat.applyReaction,
    onAck: chat.applyAck,
    onReceipt: chat.applyReceipt,
    onMarkTextFailed: chat.markTextFailed,
    onPartnerTyping: typing.handlePartnerTypingEvent,
    onTelemetrySnapshot: telemetry.applyTelemetrySnapshot,
    onPartnerTelemetry: telemetry.applyPartnerTelemetry,
    onReinviteAccepted: (matched) => void reinvite.handleReinviteAccepted(matched),
    onE2eePubkey: (pk) => void reinvite.handlePeerPubkey(pk),
    onE2eeKeyShare: (payload) => void reinvite.handleKeyShare(payload),
    onCallSignal: (ev) => void call.handleCallSignal(ev),
    onPong: telemetry.recordPong,
    sendEvent,
    onNotify,
  });

  reconnectHandlerRef.current = () => {
    void chat.syncMissedMessages();
    chat.flushQueue();
  };

  const loadInitialHistory = chat.loadInitialHistory;
  useEffect(() => {
    void loadInitialHistory();
  }, [loadInitialHistory]);

  const requestKeyIfMissing = reinvite.requestKeyIfMissing;
  useEffect(() => {
    if (connectionState !== "open") return;
    void requestKeyIfMissing();
    const hasUnread = chat.messages.some(
      (m) => m.sender_id !== session.participant_id && !m.seen_at,
    );
    if (hasUnread && document.visibilityState === "visible" && document.hasFocus()) {
      sendEvent({ type: "message.seen" });
    }
  }, [chat.messages, connectionState, requestKeyIfMissing, sendEvent, session.participant_id]);

  const sendVisibility = useCallback(
    (isVisible: boolean) => {
      sendEvent({ type: "presence.visibility", is_visible: isVisible });
      if (isVisible) sendEvent({ type: "message.seen" });
    },
    [sendEvent],
  );

  usePresence({
    enabled: connectionState === "open" || connectionState === "reconnecting",
    sendVisibility,
    onForegroundReturn: reconnectNow,
  });

  const { firstUnreadId, unreadCount, unreadReady, clearUnreadMarker } = useUnreadMarker({
    messages: chat.messages,
    loadingInitial: chat.loadingInitial,
    selfParticipantId: session.participant_id,
    initialUnreadHint: initialUnreadCount,
  });

  const scroll = useSmartScroll({
    messageCount: chat.messages.length,
    partnerTyping: typing.partnerTyping,
    initialReady: unreadReady,
    firstUnreadId,
    onReachTop: chat.loadOlderMessages,
  });
  showJumpRef.current = scroll.showJumpButton;
  useEffect(() => {
    if (!scroll.showJumpButton && pendingNewCount > 0) setPendingNewCount(0);
  }, [pendingNewCount, scroll.showJumpButton]);

  const search = useChatSearch(chat.messages, scroll.containerRef);
  const { pinToBottom, scrollToBottom } = scroll;

  const consumeReply = useCallback(() => {
    clearUnreadMarker();
    const target = replyTo;
    setReplyTo(null);
    return target;
  }, [clearUnreadMarker, replyTo]);

  const handleSendText = useCallback(
    (text: string) => {
      hapticLight();
      soundSend();
      void chat.sendText(text, consumeReply());
      requestAnimationFrame(() => scrollToBottom("smooth"));
    },
    [chat, consumeReply, scrollToBottom],
  );

  const handleSelectMediaFiles = useCallback(
    (files: File[]) => {
      hapticLight();
      soundSend();
      void chat.sendMediaFiles(files, consumeReply());
    },
    [chat, consumeReply],
  );

  const handleSendVoiceNote = useCallback(
    (note: RecordedVoiceNote) => {
      soundSend();
      chat.sendVoiceNote(note, consumeReply());
    },
    [chat, consumeReply],
  );

  const handleInputFocus = useCallback(() => {
    pinToBottom();
    window.setTimeout(pinToBottom, 140);
    window.setTimeout(pinToBottom, 300);
  }, [pinToBottom]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <ChatHeader
        partner={partner}
        connectionState={connectionState}
        inviteLink={inviteLink}
        showReinvite={!partner || (!partner.is_online && !partner.has_lock)}
        onReinvite={() => void reinvite.handleCreateAndShareReinvite()}
        onStartCall={(m) => void call.startCall(m, partner?.display_name ?? "Partner")}
        onOpenSearch={() => search.setSearchOpen((prev) => !prev)}
        onOpenInfo={() => {
          setInfoOpen(true);
          telemetry.refreshTelemetry();
        }}
        onBack={onBack}
        onNotify={onNotify}
      />

      {search.searchOpen && (
        <SearchBar
          query={search.searchQuery}
          matchCount={search.matchCount}
          activeIndex={search.activeIndex}
          onChangeQuery={search.setSearchQuery}
          onPrev={search.prevMatch}
          onNext={search.nextMatch}
          onClose={search.closeSearch}
        />
      )}

      <MessageList
        messages={chat.messages}
        selfParticipantId={session.participant_id}
        loadingInitial={chat.loadingInitial}
        loadingOlder={chat.loadingOlder}
        hasMore={chat.hasMore}
        partnerTyping={typing.partnerTyping}
        showJumpButton={scroll.showJumpButton}
        pendingNewCount={pendingNewCount}
        firstUnreadId={firstUnreadId}
        unreadCount={unreadCount}
        highlightedMessageId={search.highlightedId}
        containerRef={scroll.containerRef}
        bottomRef={scroll.bottomRef}
        unreadRef={scroll.unreadRef}
        onScroll={() => void scroll.handleScroll()}
        onJumpToBottom={() => {
          setPendingNewCount(0);
          scroll.scrollToBottom("smooth");
        }}
        onReply={(msg) => setReplyTo(toReplyRef(msg))}
        onJumpToReply={search.jumpToMessageId}
        onReact={(id: string, reaction: ReactionKey | null) => chat.sendReaction(id, reaction)}
        onOpenMedia={setMediaTarget}
        onRetryText={chat.retryText}
        onRetryMedia={chat.retryMedia}
        onCancelMedia={chat.cancelMedia}
      />

      <ChatComposer
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSendText={handleSendText}
        onSelectMediaFiles={handleSelectMediaFiles}
        onSendVoiceNote={handleSendVoiceNote}
        onTyping={typing.notifyTyping}
        onStopTyping={typing.stopSendingTyping}
        onInputFocus={handleInputFocus}
        onNotify={onNotify}
      />

      <LightboxModal target={mediaTarget} onClose={() => setMediaTarget(null)} />
      <CallOverlay {...call.overlayProps} />
      <RoomInfoSheet
        open={infoOpen}
        session={session}
        partner={partner}
        hasPendingReinvite={reinvite.hasPendingReinvite}
        onRevokeReinvite={() => void reinvite.handleRevokeReinvite()}
        telemetryByParticipant={telemetry.telemetryByParticipant}
        onClose={() => setInfoOpen(false)}
      />
    </div>
  );
}
