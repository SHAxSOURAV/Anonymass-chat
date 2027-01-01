import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../../shared/types";

interface UseUnreadMarkerOptions {
  messages: ChatMessage[];
  loadingInitial: boolean;
  selfParticipantId: string;
  initialUnreadHint?: number;
}

interface UnreadMarkerState {
  firstUnreadId: string | null;
  unreadCount: number;
  ready: boolean;
}

export function useUnreadMarker({
  messages,
  loadingInitial,
  selfParticipantId,
  initialUnreadHint = 0,
}: UseUnreadMarkerOptions) {
  const capturedRef = useRef(false);
  const [state, setState] = useState<UnreadMarkerState>({
    firstUnreadId: null,
    unreadCount: 0,
    ready: false,
  });

  useEffect(() => {
    if (loadingInitial || capturedRef.current) return;
    capturedRef.current = true;

    let firstId: string | null = null;
    let inViewCount = 0;
    for (const msg of messages) {
      if (msg.sender_id !== selfParticipantId && !msg.seen_at) {
        if (firstId === null) firstId = msg.client_id;
        inViewCount += 1;
      }
    }

    setState({
      firstUnreadId: firstId,
      unreadCount: firstId ? Math.max(inViewCount, initialUnreadHint) : 0,
      ready: true,
    });
  }, [initialUnreadHint, loadingInitial, messages, selfParticipantId]);

  const clearUnreadMarker = useCallback(() => {
    setState((curr) =>
      curr.firstUnreadId === null ? curr : { ...curr, firstUnreadId: null, unreadCount: 0 },
    );
  }, []);

  return {
    firstUnreadId: state.firstUnreadId,
    unreadCount: state.unreadCount,
    unreadReady: state.ready,
    clearUnreadMarker,
  };
}
