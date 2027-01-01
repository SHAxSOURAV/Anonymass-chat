import { Check, CheckCheck, Loader2, Reply, SmilePlus } from "lucide-react";
import { hapticLight, hapticSelection } from "../../shared/feedback/haptics";
import { formatMessageTime } from "../../shared/time-format";
import type { ChatMessage, MediaPreviewTarget, ReactionKey } from "../../shared/types";
import { CallLogBubble } from "../calls/call-log-bubble";
import { AudioBubble } from "../media/audio-bubble";
import { PhotoBubble } from "../media/photo-bubble";
import { VideoBubble } from "../media/video-bubble";
import { LinkifiedText } from "./linkified-text";
import { ReactionChips, ReactionPicker } from "./reaction-picker";
import { useSwipeReply } from "./use-swipe-reply";

interface MessageBubbleProps {
  message: ChatMessage;
  isOwn: boolean;
  selfParticipantId: string;
  showDetails: boolean;
  showReactions: boolean;
  isHighlighted: boolean;
  groupedWithPrev: boolean;
  onToggleDetails: () => void;
  onOpenReactions: () => void;
  onCloseReactions: () => void;
  onSelectReaction: (reaction: ReactionKey | null) => void;
  onReply: () => void;
  onJumpToReply: (messageId: string) => void;
  onOpenMedia: (target: MediaPreviewTarget) => void;
  onRetryText: (clientId: string) => void;
  onRetryMedia: (clientId: string) => void;
  onCancelMedia: (clientId: string) => void;
}

export function MessageBubble({
  message,
  isOwn,
  selfParticipantId,
  showDetails,
  showReactions,
  isHighlighted,
  groupedWithPrev,
  onToggleDetails,
  onOpenReactions,
  onCloseReactions,
  onSelectReaction,
  onReply,
  onJumpToReply,
  onOpenMedia,
  onRetryText,
  onRetryMedia,
  onCancelMedia,
}: MessageBubbleProps) {
  const { rowRef, iconRef, bindPointer } = useSwipeReply(onReply);
  if (message.type === "call") {
    return (
      <div data-message-id={message.message_id} className="my-1 flex justify-center">
        <CallLogBubble message={message} />
      </div>
    );
  }
  const isSending = message.localStatus === "sending";
  const isFailed = message.localStatus === "failed";
  const isSeen = Boolean(message.seen_at);
  const isDelivered = Boolean(message.delivered_at);
  const showMeta = showDetails || (isOwn && (isSending || isFailed));
  const reactions = message.reactions ?? {};
  const myReaction = reactions[selfParticipantId] ?? null;

  const radiusClass = isOwn
    ? `rounded-br-md ${groupedWithPrev ? "rounded-tr-md" : ""}`
    : `rounded-bl-md ${groupedWithPrev ? "rounded-tl-md" : ""}`;

  const quoteBlock = message.reply_to ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        hapticLight();
        if (message.reply_to) onJumpToReply(message.reply_to.message_id);
      }}
      className={`mb-1 max-w-[78%] truncate rounded-xl border-l-2 border-accent px-2.5 py-1 text-left text-[11px] transition active:scale-[0.98] ${
        isOwn ? "bg-accent/25 text-ink" : "bg-glass text-ink-muted"
      }`}
    >
      <span className="font-semibold text-accent">{message.reply_to.sender_name}: </span>
      <span>
        {message.reply_to.preview ||
          (message.reply_to.type === "text" ? "Message" : message.reply_to.type)}
      </span>
    </button>
  ) : null;

  const bubbleContent =
    message.type === "image" ? (
      <PhotoBubble
        message={message}
        onOpen={onOpenMedia}
        onRetry={isOwn ? () => onRetryMedia(message.client_id) : undefined}
        onCancel={isOwn ? () => onCancelMedia(message.client_id) : undefined}
      />
    ) : message.type === "video" ? (
      <VideoBubble
        message={message}
        onOpen={onOpenMedia}
        onRetry={isOwn ? () => onRetryMedia(message.client_id) : undefined}
        onCancel={isOwn ? () => onCancelMedia(message.client_id) : undefined}
      />
    ) : message.type === "audio" ? (
      <AudioBubble
        message={message}
        isOwn={isOwn}
        onRetry={isOwn ? () => onRetryMedia(message.client_id) : undefined}
      />
    ) : (
      <button
        type="button"
        onClick={() => {
          hapticSelection();
          if (showReactions) onCloseReactions();
          else onToggleDetails();
        }}
        className={`max-w-full cursor-pointer rounded-2xl px-3.5 py-2 text-left text-[14.5px] leading-snug transition active:scale-[0.99] ${radiusClass} ${
          isOwn ? "bg-accent text-white shadow-sm" : "glass-surface text-ink"
        } ${isSending ? "opacity-80" : ""}`}
      >
        <LinkifiedText text={message.text ?? ""} isOwn={isOwn} />
      </button>
    );

  const emojiTrigger = showDetails && !isSending && !isFailed && (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        hapticSelection();
        if (showReactions) onCloseReactions();
        else onOpenReactions();
      }}
      aria-label="Add reaction"
      className="glass-strong animate-modal-in flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:text-ink active:scale-90"
    >
      <SmilePlus className="h-3.5 w-3.5" />
    </button>
  );

  return (
    <div
      data-message-id={message.message_id}
      className={`relative rounded-2xl transition-colors duration-300 ${
        isHighlighted ? "bg-accent-soft/60 px-1 py-0.5" : ""
      }`}
    >
      <div
        ref={iconRef}
        aria-hidden="true"
        style={{
          opacity: 0,
          left: isOwn ? "auto" : "6px",
          right: isOwn ? "6px" : "auto",
          transform: "translate3d(0, -50%, 0) scale(0.55)",
        }}
        className="pointer-events-none absolute top-1/2 z-0 flex h-8 w-8 items-center justify-center rounded-full bg-accent-soft text-accent"
      >
        <Reply className="h-4 w-4" />
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: swipe gesture row wraps interactive bubble controls */}
      <div
        ref={rowRef}
        role="group"
        {...bindPointer(onOpenReactions)}
        onDoubleClick={() => {
          hapticSelection();
          onOpenReactions();
        }}
        className={`animate-msg-in relative z-10 flex touch-pan-y select-none flex-col will-change-transform ${
          isOwn ? "items-end" : "items-start"
        }`}
      >
        {showReactions && (
          <ReactionPicker
            isOwn={isOwn}
            activeReaction={myReaction}
            onSelect={(r) => {
              onSelectReaction(r);
              onCloseReactions();
            }}
          />
        )}

        {quoteBlock}

        <div
          className={`flex max-w-[88%] items-center gap-1.5 ${
            isOwn ? "flex-row" : "flex-row-reverse"
          }`}
        >
          {emojiTrigger}
          <div className="min-w-0 max-w-full">{bubbleContent}</div>
        </div>

        <ReactionChips
          reactions={reactions}
          isOwn={isOwn}
          selfParticipantId={selfParticipantId}
          onToggle={onSelectReaction}
        />

        {showMeta && (
          <div
            className={`animate-msg-in tabular-nums mt-1 flex flex-col gap-0.5 px-1 text-[10px] text-ink-subtle ${
              isOwn ? "items-end" : "items-start"
            }`}
          >
            {showDetails && !isOwn && (
              <span>
                {formatMessageTime(message.created_at)} · {message.sender_name}
              </span>
            )}
            {showDetails && isOwn && !isSending && !isFailed && (
              <>
                <div className="flex items-center gap-1">
                  <span>Sent {formatMessageTime(message.created_at)}</span>
                  {!isDelivered && !isSeen && <Check className="h-3 w-3 text-ink-subtle" />}
                </div>
                {message.delivered_at && (
                  <div className="flex items-center gap-1">
                    <span>Delivered {formatMessageTime(message.delivered_at)}</span>
                    {!isSeen && <CheckCheck className="h-3 w-3 text-ink-subtle" />}
                  </div>
                )}
                {message.seen_at && (
                  <div className="flex items-center gap-1 text-online">
                    <span>Seen {formatMessageTime(message.seen_at)}</span>
                    <CheckCheck className="h-3 w-3 text-online" />
                  </div>
                )}
              </>
            )}
            {isOwn && isSending && <Loader2 className="h-3 w-3 animate-spin text-ink-subtle" />}
            {isOwn && isFailed && message.type === "text" && (
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  onRetryText(message.client_id);
                }}
                className="font-medium text-danger"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
