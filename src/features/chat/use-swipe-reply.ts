import { type MouseEvent, type PointerEvent, useRef } from "react";
import { hapticSelection } from "../../shared/feedback/haptics";

const LOCK_PX = 8;
const TRIGGER_PX = 52;
const MAX_OFFSET_PX = 76;

/**
 * Modern Pointer Events + touch-action: pan-y swipe-to-reply hook (verified via Context7 MDN).
 * Works seamlessly on text, image, video, and audio bubbles on touch and mouse/trackpad:
 * - Captures pointer once horizontal drag begins so the bubble tracks even outside its bounds.
 * - Suppresses trailing click events after a swipe so releasing an image never opens the lightbox.
 * - Supports dragging either left or right, dynamically positioning the reply icon behind the edge.
 */
export function useSwipeReply(onReply: () => void) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const iconRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const didDragRef = useRef(false);
  const triggeredRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);

  const resetVisuals = () => {
    const row = rowRef.current;
    if (row) {
      row.style.transition = "transform 280ms cubic-bezier(0.22, 1.25, 0.36, 1)";
      row.style.transform = "translate3d(0, 0, 0)";
    }
    const icon = iconRef.current;
    if (icon) {
      icon.style.transition = "transform 200ms ease, opacity 180ms ease";
      icon.style.opacity = "0";
      icon.style.transform = "translate3d(0, -50%, 0) scale(0.55)";
    }
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const finishGesture = (el: HTMLDivElement | null, pointerId: number) => {
    clearLongPress();
    if (el?.hasPointerCapture?.(pointerId)) {
      try {
        el.releasePointerCapture(pointerId);
      } catch {
        // Ignore already released capture.
      }
    }
    if (triggeredRef.current) {
      onReply();
    }
    pointerIdRef.current = null;
    startXRef.current = null;
    startYRef.current = null;
    draggingRef.current = false;
    triggeredRef.current = false;
    resetVisuals();
  };

  const bindPointer = (onLongPress: () => void) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      pointerIdRef.current = event.pointerId;
      startXRef.current = event.clientX;
      startYRef.current = event.clientY;
      draggingRef.current = false;
      didDragRef.current = false;
      triggeredRef.current = false;
      clearLongPress();
      longPressTimerRef.current = window.setTimeout(() => {
        if (!draggingRef.current) {
          hapticSelection();
          onLongPress();
        }
      }, 420);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (
        pointerIdRef.current !== event.pointerId ||
        startXRef.current === null ||
        startYRef.current === null
      ) {
        return;
      }
      const dx = event.clientX - startXRef.current;
      const dy = event.clientY - startYRef.current;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        clearLongPress();
      }
      if (!draggingRef.current) {
        if (Math.abs(dx) < LOCK_PX) return;
        if (Math.abs(dx) <= Math.abs(dy) * 1.1) {
          // Vertical scroll wins; release tracking cleanly.
          pointerIdRef.current = null;
          startXRef.current = null;
          startYRef.current = null;
          return;
        }
        draggingRef.current = true;
        didDragRef.current = true;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore unsupported capture targets.
        }
      }

      const absPull = Math.abs(dx);
      const damped = MAX_OFFSET_PX * (1 - Math.exp(-absPull / 78));
      const signed = dx < 0 ? -damped : damped;

      const row = rowRef.current;
      if (row) {
        row.style.transition = "none";
        row.style.transform = `translate3d(${signed}px, 0, 0)`;
      }

      const progress = Math.min(1, damped / TRIGGER_PX);
      const icon = iconRef.current;
      if (icon) {
        const pop = progress >= 1 ? 1.12 : 0.55 + progress * 0.45;
        icon.style.left = dx >= 0 ? "6px" : "auto";
        icon.style.right = dx < 0 ? "6px" : "auto";
        icon.style.transition = "none";
        icon.style.opacity = String(progress);
        icon.style.transform = `translate3d(0, -50%, 0) scale(${pop})`;
      }

      if (!triggeredRef.current && damped >= TRIGGER_PX) {
        triggeredRef.current = true;
        hapticSelection();
      } else if (triggeredRef.current && damped < TRIGGER_PX - 10) {
        triggeredRef.current = false;
      }
    },
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
      if (pointerIdRef.current !== event.pointerId) return;
      finishGesture(event.currentTarget, event.pointerId);
    },
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) => {
      if (pointerIdRef.current !== event.pointerId) return;
      triggeredRef.current = false;
      finishGesture(event.currentTarget, event.pointerId);
    },
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
      if (didDragRef.current) {
        didDragRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
  });

  return { rowRef, iconRef, bindPointer };
}
