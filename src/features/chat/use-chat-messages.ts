import { useCallback, useRef, useState } from "react";
import type { ChatMessage, ReactionKey, ReplyRef, StoredRoomSession } from "../../shared/types";
import { useMediaSender } from "../media/use-media-sender";
import { fetchRoomMessages } from "./api";
import { decryptMessageForRoom, decryptMessagesForRoom, encryptTextForRoom } from "./e2ee";
import { makeClientId, mergeMessages, type QueuedText } from "./message-helpers";

interface QueuedEncryptedText extends QueuedText {
  encrypted: boolean;
  enc_iv: string | null;
  key_epoch: number;
  reply_to: ReplyRef | null;
}

function sendFramePayload(item: QueuedEncryptedText): Record<string, unknown> {
  return {
    type: "message.send",
    client_id: item.clientId,
    text: item.text,
    encrypted: item.encrypted,
    enc_iv: item.enc_iv,
    key_epoch: item.key_epoch,
    reply_to: item.reply_to,
  };
}

export function useChatMessages(
  session: StoredRoomSession,
  sendEvent: (payload: Record<string, unknown>) => boolean,
  onNotify: (msg: string) => void,
) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const pendingQueueRef = useRef<Map<string, QueuedEncryptedText>>(new Map());
  const latestCreatedAtRef = useRef<string | null>(null);

  const updateLatestRef = useCallback((list: ChatMessage[]) => {
    const delivered = list.filter((m) => m.localStatus !== "sending" && m.localStatus !== "failed");
    const last = delivered[delivered.length - 1];
    if (last) latestCreatedAtRef.current = last.created_at;
  }, []);

  const loadInitialHistory = useCallback(async () => {
    setLoadingInitial(true);
    try {
      const data = await fetchRoomMessages({ roomCode: session.room_code, limit: 30 });
      const decrypted = await decryptMessagesForRoom(session.room_code, data.messages);
      setMessages((prev) => {
        const merged = mergeMessages(prev, decrypted);
        updateLatestRef(merged);
        return merged;
      });
      setHasMore(data.has_more);
      setNextCursor(data.next_cursor);
    } catch {
      onNotify("Load failed");
    } finally {
      setLoadingInitial(false);
    }
  }, [onNotify, session.room_code, updateLatestRef]);

  const loadOlderMessages = useCallback(async (): Promise<boolean> => {
    if (!hasMore || !nextCursor || loadingOlder) return false;
    setLoadingOlder(true);
    try {
      const data = await fetchRoomMessages({
        roomCode: session.room_code,
        before: nextCursor,
        limit: 30,
      });
      const decrypted = await decryptMessagesForRoom(session.room_code, data.messages);
      setMessages((prev) => mergeMessages(prev, decrypted));
      setHasMore(data.has_more);
      setNextCursor(data.next_cursor);
      return decrypted.length > 0;
    } catch {
      return false;
    } finally {
      setLoadingOlder(false);
    }
  }, [hasMore, loadingOlder, nextCursor, session.room_code]);

  const syncMissedMessages = useCallback(async () => {
    const after = latestCreatedAtRef.current;
    if (!after) {
      await loadInitialHistory();
      return;
    }
    try {
      const data = await fetchRoomMessages({ roomCode: session.room_code, after, limit: 100 });
      if (data.messages.length === 0) return;
      const decrypted = await decryptMessagesForRoom(session.room_code, data.messages);
      setMessages((prev) => {
        const merged = mergeMessages(prev, decrypted);
        updateLatestRef(merged);
        return merged;
      });
    } catch {
      // Next reconnect retries.
    }
  }, [loadInitialHistory, session.room_code, updateLatestRef]);

  const applyIncomingMessage = useCallback(
    async (msg: ChatMessage) => {
      pendingQueueRef.current.delete(msg.client_id);
      const decrypted = await decryptMessageForRoom(session.room_code, msg);
      setMessages((prev) => {
        const merged = mergeMessages(prev, [decrypted]);
        updateLatestRef(merged);
        return merged;
      });
    },
    [session.room_code, updateLatestRef],
  );

  const applyReaction = useCallback(
    (messageId: string, participantId: string, reaction: string | null) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.message_id !== messageId) return m;
          const next = { ...(m.reactions ?? {}) };
          if (reaction) next[participantId] = reaction;
          else delete next[participantId];
          return { ...m, reactions: next };
        }),
      );
    },
    [],
  );

  const applyAck = useCallback(
    (clientId: string, messageId: string, createdAt: string, deliveredAt?: string | null) => {
      pendingQueueRef.current.delete(clientId);
      setMessages((prev) =>
        prev.map((m) =>
          m.client_id === clientId
            ? {
                ...m,
                message_id: messageId,
                created_at: createdAt,
                delivered_at: deliveredAt ?? m.delivered_at,
                localStatus: "sent",
              }
            : m,
        ),
      );
    },
    [],
  );

  const applyReceipt = useCallback(
    (readerId: string, status: "delivered" | "seen", timestamp: string) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.sender_id === readerId) return m;
          if (status === "delivered" && !m.delivered_at) return { ...m, delivered_at: timestamp };
          if (status === "seen" && !m.seen_at) {
            return { ...m, delivered_at: m.delivered_at ?? timestamp, seen_at: timestamp };
          }
          return m;
        }),
      );
    },
    [],
  );

  const markMessageFailed = useCallback((id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.client_id === id ? { ...m, localStatus: "failed" } : m)),
    );
  }, []);

  const markMessageSending = useCallback((id: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.client_id === id ? { ...m, localStatus: "sending", localProgress: 0 } : m,
      ),
    );
  }, []);

  const removeMessage = useCallback((id: string) => {
    setMessages((prev) => prev.filter((m) => m.client_id !== id));
  }, []);

  const updateMediaProgress = useCallback((id: string, pct: number) => {
    setMessages((prev) => prev.map((m) => (m.client_id === id ? { ...m, localProgress: pct } : m)));
  }, []);

  const addOptimisticMessage = useCallback((msg: ChatMessage) => {
    setMessages((prev) => [...prev, msg]);
  }, []);

  const sendText = useCallback(
    async (rawText: string, replyTo: ReplyRef | null = null) => {
      const text = rawText.trim();
      if (!text) return;
      const clientId = makeClientId();
      setMessages((prev) => [
        ...prev,
        {
          message_id: clientId,
          client_id: clientId,
          room_code: session.room_code,
          sender_id: session.participant_id,
          sender_name: session.display_name,
          type: "text",
          text,
          reply_to: replyTo,
          media: null,
          created_at: new Date().toISOString(),
          localStatus: "sending",
        },
      ]);
      const enc = await encryptTextForRoom(session.room_code, text);
      const item: QueuedEncryptedText = { clientId, ...enc, reply_to: replyTo };
      pendingQueueRef.current.set(clientId, item);
      if (!sendEvent(sendFramePayload(item))) markMessageFailed(clientId);
    },
    [markMessageFailed, sendEvent, session.display_name, session.participant_id, session.room_code],
  );

  const retryText = useCallback(
    (clientId: string) => {
      const item = pendingQueueRef.current.get(clientId);
      if (!item) return;
      markMessageSending(clientId);
      if (!sendEvent(sendFramePayload(item))) markMessageFailed(clientId);
    },
    [markMessageFailed, markMessageSending, sendEvent],
  );

  const sendReaction = useCallback(
    (messageId: string, reaction: ReactionKey | null) => {
      applyReaction(messageId, session.participant_id, reaction);
      sendEvent({ type: "message.reaction", message_id: messageId, reaction });
    },
    [applyReaction, sendEvent, session.participant_id],
  );

  const flushQueue = useCallback(() => {
    for (const item of pendingQueueRef.current.values()) {
      if (sendEvent(sendFramePayload(item))) markMessageSending(item.clientId);
    }
  }, [markMessageSending, sendEvent]);

  const media = useMediaSender({
    session,
    onAddOptimistic: addOptimisticMessage,
    onUpdateProgress: updateMediaProgress,
    onMarkFailed: markMessageFailed,
    onMarkSending: markMessageSending,
    onRemoveMessage: removeMessage,
    onComplete: (m) => void applyIncomingMessage(m),
    onNotify,
  });

  return {
    messages,
    loadingInitial,
    loadingOlder,
    hasMore,
    loadInitialHistory,
    loadOlderMessages,
    syncMissedMessages,
    applyIncomingMessage,
    applyReaction,
    applyAck,
    applyReceipt,
    markTextFailed: markMessageFailed,
    sendText,
    retryText,
    sendReaction,
    flushQueue,
    sendMediaFiles: media.sendMediaFiles,
    sendVoiceNote: media.sendVoiceNote,
    cancelMedia: media.cancelMedia,
    retryMedia: media.retryMedia,
  };
}
