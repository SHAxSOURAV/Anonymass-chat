import { ChevronDown, Loader2, Lock } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { formatDaySeparator } from "../../shared/time-format";
import type { ChatMessage, MediaPreviewTarget, ReactionKey } from "../../shared/types";
import { MessageBubble } from "./message-bubble";
import { TypingBubble } from "./typing-bubble";
import { useElasticScroll } from "./use-elastic-scroll";

interface MessageListProps {
  messages: ChatMessage[];
  selfParticipantId: string;
  loadingInitial: boolean;
  loadingOlder: boolean;
  hasMore: boolean;
  partnerTyping: boolean;
  showJumpButton: boolean;
  pendingNewCount: number;
  firstUnreadId: string | null;
  unreadCount: number;
  highlightedMessageId: string | null;
  containerRef: RefObject<HTMLDivElement | null>;
  bottomRef: RefObject<HTMLDivElement | null>;
  unreadRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onJumpToBottom: () => void;
  onReply: (message: ChatMessage) => void;
  onJumpToReply: (messageId: string) => void;
  onReact: (messageId: string, reaction: ReactionKey | null) => void;
  onOpenMedia: (target: MediaPreviewTarget) => void;
  onRetryText: (clientId: string) => void;
  onRetryMedia: (clientId: string) => void;
  onCancelMedia: (clientId: string) => void;
}

function minuteKey(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}-${date.getHours()}-${date.getMinutes()}`;
}

export function MessageList({
  messages,
  selfParticipantId,
  loadingInitial,
  loadingOlder,
  hasMore,
  partnerTyping,
  showJumpButton,
  pendingNewCount,
  firstUnreadId,
  unreadCount,
  highlightedMessageId,
  containerRef,
  bottomRef,
  unreadRef,
  onScroll,
  onJumpToBottom,
  onReply,
  onJumpToReply,
  onReact,
  onOpenMedia,
  onRetryText,
  onRetryMedia,
  onCancelMedia,
}: MessageListProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { elasticEdge } = useElasticScroll(containerRef, contentRef);
  let prevDay = "";

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      {elasticEdge === "top" && !hasMore && messages.length > 0 && (
        <div className="animate-msg-in pointer-events-none absolute top-2.5 left-1/2 z-20 -translate-x-1/2">
          <span className="glass-surface rounded-full px-3 py-0.5 text-[10px] font-medium text-ink-muted">
            Start
          </span>
        </div>
      )}

      {elasticEdge === "bottom" && messages.length > 0 && (
        <div className="animate-msg-in pointer-events-none absolute bottom-2.5 left-1/2 z-20 -translate-x-1/2">
          <span className="glass-surface rounded-full px-3 py-0.5 text-[10px] font-medium text-ink-muted">
            Latest
          </span>
        </div>
      )}

      <div
        ref={containerRef}
        onScroll={onScroll}
        className="no-scrollbar h-full overflow-y-auto overscroll-y-contain px-3.5 py-4"
      >
        <div
          ref={contentRef}
          className="flex min-h-full flex-col justify-end will-change-transform"
        >
          {loadingOlder && (
            <div className="flex justify-center py-2">
              <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
            </div>
          )}

          {loadingInitial ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-accent" />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <div className="glass-surface flex h-11 w-11 items-center justify-center rounded-2xl text-accent">
                <Lock className="h-5 w-5" />
              </div>
              <p className="text-xs font-medium text-ink-muted">No messages</p>
            </div>
          ) : (
            messages.map((message, idx) => {
              const dayLabel = formatDaySeparator(message.created_at);
              const showDay = dayLabel !== prevDay;
              prevDay = dayLabel;

              const prev = messages[idx - 1];
              const currMinute = minuteKey(message.created_at);
              const groupedWithPrev = Boolean(
                !showDay &&
                  prev &&
                  prev.sender_id === message.sender_id &&
                  minuteKey(prev.created_at) === currMinute,
              );
              const spacingClass = idx === 0 ? "" : groupedWithPrev ? "mt-1" : "mt-3";
              const isSelected = selectedId === message.client_id;
              const isFirstUnread = firstUnreadId === message.client_id;

              return (
                <div key={message.client_id} className={`flex flex-col ${spacingClass}`}>
                  {showDay && (
                    <div className="my-2 flex justify-center">
                      <span className="glass-surface rounded-full px-3 py-0.5 text-[10px] font-medium text-ink-muted">
                        {dayLabel}
                      </span>
                    </div>
                  )}
                  {isFirstUnread && (
                    <div ref={unreadRef} className="my-3 flex items-center gap-2">
                      <span className="h-px flex-1 bg-accent/40" />
                      <span className="tabular-nums rounded-full border border-accent/40 bg-accent-soft px-2.5 py-0.5 text-[10px] font-medium text-accent">
                        {unreadCount > 0 ? `${unreadCount} unread` : "Unread"}
                      </span>
                      <span className="h-px flex-1 bg-accent/40" />
                    </div>
                  )}
                  <MessageBubble
                    message={message}
                    isOwn={message.sender_id === selfParticipantId}
                    selfParticipantId={selfParticipantId}
                    showDetails={isSelected}
                    showReactions={reactionTargetId === message.message_id}
                    isHighlighted={highlightedMessageId === message.message_id}
                    groupedWithPrev={groupedWithPrev}
                    onToggleDetails={() => {
                      setSelectedId((curr) =>
                        curr === message.client_id ? null : message.client_id,
                      );
                      setReactionTargetId(null);
                    }}
                    onOpenReactions={() => setReactionTargetId(message.message_id)}
                    onCloseReactions={() => setReactionTargetId(null)}
                    onSelectReaction={(reaction) => onReact(message.message_id, reaction)}
                    onReply={() => onReply(message)}
                    onJumpToReply={onJumpToReply}
                    onOpenMedia={onOpenMedia}
                    onRetryText={onRetryText}
                    onRetryMedia={onRetryMedia}
                    onCancelMedia={onCancelMedia}
                  />
                </div>
              );
            })
          )}

          {partnerTyping && (
            <div className="mt-3">
              <TypingBubble />
            </div>
          )}
          <div ref={bottomRef} className="h-1 shrink-0" />
        </div>
      </div>

      {showJumpButton && (
        <button
          type="button"
          onClick={onJumpToBottom}
          aria-label="Scroll to newest message"
          className="glass-strong animate-modal-in absolute right-4 bottom-3 flex h-9 w-9 items-center justify-center rounded-full text-ink shadow-lg transition active:scale-95"
        >
          <ChevronDown className="h-4 w-4" />
          {pendingNewCount > 0 && (
            <span className="tabular-nums absolute -top-1.5 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
              {pendingNewCount > 99 ? "99+" : pendingNewCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
}
