import { useCallback, useEffect, useRef, useState } from "react";
import { hapticScrollDetent, hapticScrollEdge } from "../../shared/feedback/haptics";

interface UseSmartScrollOptions {
  messageCount: number;
  partnerTyping: boolean;
  initialReady: boolean;
  firstUnreadId: string | null;
  onReachTop: () => Promise<boolean>;
}

const NEAR_BOTTOM_PX = 160;
const EDGE_HIT_PX = 2;
const EDGE_REARM_PX = 28;
const DETENT_STEP_PX = 96;
const DETENT_COOLDOWN_MS = 70;
const EDGE_COOLDOWN_MS = 220;

export function useSmartScroll({
  messageCount,
  partnerTyping,
  initialReady,
  firstUnreadId,
  onReachTop,
}: UseSmartScrollOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const unreadRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const loadingTopRef = useRef(false);
  const didInitialScrollRef = useRef(false);

  const atTopEdgeRef = useRef(false);
  const atBottomEdgeRef = useRef(true);
  const lastDetentYRef = useRef<number | null>(null);
  const lastDetentAtRef = useRef(0);
  const lastEdgeAtRef = useRef(0);
  const suppressHapticsUntilRef = useRef(0);

  const [showJumpButton, setShowJumpButton] = useState(false);

  const suppressNextHaptics = useCallback(() => {
    suppressHapticsUntilRef.current = performance.now() + 260;
  }, []);

  const pinToBottom = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    suppressNextHaptics();
    el.scrollTop = el.scrollHeight;
    lastDetentYRef.current = el.scrollTop;
    atBottomEdgeRef.current = true;
    nearBottomRef.current = true;
    setShowJumpButton(false);
  }, [suppressNextHaptics]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      if (behavior === "auto") {
        pinToBottom();
        return;
      }
      suppressNextHaptics();
      bottomRef.current?.scrollIntoView({ behavior, block: "end" });
      atBottomEdgeRef.current = true;
      nearBottomRef.current = true;
      setShowJumpButton(false);
    },
    [pinToBottom, suppressNextHaptics],
  );

  const handleScroll = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;

    const top = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - top - el.clientHeight;
    const isNear = distanceFromBottom < NEAR_BOTTOM_PX;
    nearBottomRef.current = isNear;
    setShowJumpButton(!isNear);

    const now = performance.now();
    const isScrollable = el.scrollHeight > el.clientHeight + 8;
    if (isScrollable && now >= suppressHapticsUntilRef.current) {
      if (top <= EDGE_HIT_PX) {
        if (!atTopEdgeRef.current && now - lastEdgeAtRef.current >= EDGE_COOLDOWN_MS) {
          hapticScrollEdge();
          lastEdgeAtRef.current = now;
        }
        atTopEdgeRef.current = true;
      } else if (top > EDGE_REARM_PX) {
        atTopEdgeRef.current = false;
      }

      if (distanceFromBottom <= EDGE_HIT_PX) {
        if (!atBottomEdgeRef.current && now - lastEdgeAtRef.current >= EDGE_COOLDOWN_MS) {
          hapticScrollEdge();
          lastEdgeAtRef.current = now;
        }
        atBottomEdgeRef.current = true;
      } else if (distanceFromBottom > EDGE_REARM_PX) {
        atBottomEdgeRef.current = false;
      }

      if (lastDetentYRef.current === null) {
        lastDetentYRef.current = top;
      } else if (
        Math.abs(top - lastDetentYRef.current) >= DETENT_STEP_PX &&
        now - lastDetentAtRef.current >= DETENT_COOLDOWN_MS
      ) {
        hapticScrollDetent();
        lastDetentYRef.current = top;
        lastDetentAtRef.current = now;
      }
    } else {
      lastDetentYRef.current = top;
    }

    if (top < 64 && !loadingTopRef.current) {
      loadingTopRef.current = true;
      const prevHeight = el.scrollHeight;
      const prevTop = el.scrollTop;
      const loaded = await onReachTop();
      if (loaded) {
        suppressNextHaptics();
        requestAnimationFrame(() => {
          const delta = el.scrollHeight - prevHeight;
          el.scrollTop = prevTop + delta;
          lastDetentYRef.current = el.scrollTop;
        });
      }
      loadingTopRef.current = false;
    }
  }, [onReachTop, suppressNextHaptics]);

  // Keep latest messages visible when Android/iOS virtual keyboard shrinks the list.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let prevHeight = el.clientHeight;
    const observer = new ResizeObserver(() => {
      const nextHeight = el.clientHeight;
      if (nextHeight < prevHeight && nearBottomRef.current) {
        suppressNextHaptics();
        el.scrollTop = el.scrollHeight;
        lastDetentYRef.current = el.scrollTop;
      }
      prevHeight = nextHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [suppressNextHaptics]);

  useEffect(() => {
    if (!initialReady) return;
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      if (firstUnreadId && unreadRef.current) {
        suppressNextHaptics();
        unreadRef.current.scrollIntoView({ behavior: "auto", block: "center" });
        const el = containerRef.current;
        if (el) {
          lastDetentYRef.current = el.scrollTop;
          const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
          const isNear = distance < NEAR_BOTTOM_PX;
          nearBottomRef.current = isNear;
          atBottomEdgeRef.current = distance <= EDGE_HIT_PX;
          setShowJumpButton(!isNear);
        }
        return;
      }
      if (messageCount > 0) {
        pinToBottom();
      }
      return;
    }
    if (messageCount === 0 && !partnerTyping) return;
    if (nearBottomRef.current) {
      scrollToBottom(messageCount <= 30 ? "auto" : "smooth");
    }
  }, [
    firstUnreadId,
    initialReady,
    messageCount,
    partnerTyping,
    pinToBottom,
    scrollToBottom,
    suppressNextHaptics,
  ]);

  return {
    containerRef,
    bottomRef,
    unreadRef,
    showJumpButton,
    handleScroll,
    scrollToBottom,
    pinToBottom,
  };
}
