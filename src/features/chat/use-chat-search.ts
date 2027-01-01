import { type RefObject, useCallback, useMemo, useState } from "react";
import type { ChatMessage, ReplyRef } from "../../shared/types";

export function toReplyRef(message: ChatMessage): ReplyRef {
  return {
    message_id: message.message_id,
    sender_id: message.sender_id,
    sender_name: message.sender_name,
    type: message.type,
    preview: (message.text ?? "").slice(0, 80),
  };
}

export function useChatSearch(
  messages: ChatMessage[],
  containerRef: RefObject<HTMLDivElement | null>,
) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIdx, setSearchIdx] = useState(0);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const matches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter((m) => m.type === "text" && (m.text ?? "").toLowerCase().includes(q))
      .map((m) => m.message_id);
  }, [messages, searchQuery]);

  const jumpToMessageId = useCallback(
    (messageId: string) => {
      const el = containerRef.current?.querySelector(`[data-message-id="${messageId}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedId(messageId);
      window.setTimeout(() => setHighlightedId((c) => (c === messageId ? null : c)), 1400);
    },
    [containerRef],
  );

  const stepMatch = useCallback(
    (delta: number) => {
      if (matches.length === 0) return;
      const next = (searchIdx + delta + matches.length) % matches.length;
      setSearchIdx(next);
      jumpToMessageId(matches[next]);
    },
    [jumpToMessageId, matches, searchIdx],
  );

  return {
    searchOpen,
    setSearchOpen,
    searchQuery,
    setSearchQuery: (val: string) => {
      setSearchQuery(val);
      setSearchIdx(0);
    },
    matchCount: matches.length,
    activeIndex: matches.length ? searchIdx % matches.length : 0,
    highlightedId,
    jumpToMessageId,
    prevMatch: () => stepMatch(-1),
    nextMatch: () => stepMatch(1),
    closeSearch: () => {
      setSearchOpen(false);
      setSearchQuery("");
    },
  };
}
