import { type RefObject, useEffect, useRef, useState } from "react";
import { hapticScrollEdge } from "../../shared/feedback/haptics";

const MAX_PULL_PX = 68;
const DAMPING_PX = 140;
const EDGE_PX = 2;
const SPRING_TRANSITION = "transform 340ms cubic-bezier(0.22, 1.35, 0.36, 1)";

function rubberBand(rawDistance: number): number {
  const sign = rawDistance < 0 ? -1 : 1;
  return sign * MAX_PULL_PX * (1 - Math.exp(-Math.abs(rawDistance) / DAMPING_PX));
}

export type ElasticEdge = "top" | "bottom" | null;

/**
 * Adds 60fps GPU-accelerated elastic rubber-band overscroll at the top (oldest)
 * and bottom (latest) boundaries using modern touch + wheel events and
 * overscroll-behavior: contain.
 */
export function useElasticScroll(
  containerRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
) {
  const [edge, setEdge] = useState<ElasticEdge>(null);
  const edgeRef = useRef<ElasticEdge>(null);
  const hapticFiredRef = useRef(false);
  const pullRef = useRef(0);
  const startYRef = useRef<number | null>(null);
  const wheelDeltaRef = useRef(0);
  const wheelResetRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    const content = contentRef.current;
    if (!el || !content) return;

    const applyTransform = (px: number, animate: boolean) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        content.style.transition = animate ? SPRING_TRANSITION : "none";
        content.style.transform = px === 0 ? "translate3d(0, 0, 0)" : `translate3d(0, ${px}px, 0)`;
      });
    };

    const setActiveEdge = (next: ElasticEdge) => {
      if (edgeRef.current !== next) {
        edgeRef.current = next;
        setEdge(next);
      }
    };

    const release = () => {
      startYRef.current = null;
      wheelDeltaRef.current = 0;
      if (pullRef.current !== 0) {
        pullRef.current = 0;
        applyTransform(0, true);
      }
      hapticFiredRef.current = false;
      setActiveEdge(null);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      startYRef.current = event.touches[0].clientY;
      pullRef.current = 0;
      hapticFiredRef.current = false;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (startYRef.current === null || event.touches.length !== 1) return;
      const dy = event.touches[0].clientY - startYRef.current;
      const atTop = el.scrollTop <= EDGE_PX;
      const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const atBottom = distBottom <= EDGE_PX;

      if ((atTop && dy > 0) || (atBottom && dy < 0)) {
        const offset = rubberBand(dy);
        pullRef.current = offset;
        applyTransform(offset, false);
        setActiveEdge(dy > 0 ? "top" : "bottom");
        if (!hapticFiredRef.current && Math.abs(offset) >= 12) {
          hapticScrollEdge();
          hapticFiredRef.current = true;
        }
      } else if (pullRef.current !== 0) {
        release();
      }
    };

    const onWheel = (event: WheelEvent) => {
      const dy = event.deltaY;
      if (dy === 0) return;
      const atTop = el.scrollTop <= EDGE_PX;
      const distBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const atBottom = distBottom <= EDGE_PX;

      if ((atTop && dy < 0) || (atBottom && dy > 0)) {
        wheelDeltaRef.current = Math.max(-260, Math.min(260, wheelDeltaRef.current - dy * 0.7));
        const offset = rubberBand(wheelDeltaRef.current);
        pullRef.current = offset;
        applyTransform(offset, false);
        setActiveEdge(offset > 0 ? "top" : "bottom");
        if (!hapticFiredRef.current && Math.abs(offset) >= 12) {
          hapticScrollEdge();
          hapticFiredRef.current = true;
        }
        if (wheelResetRef.current !== null) {
          window.clearTimeout(wheelResetRef.current);
        }
        wheelResetRef.current = window.setTimeout(release, 140);
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", release, { passive: true });
    el.addEventListener("touchcancel", release, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });

    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (wheelResetRef.current !== null) window.clearTimeout(wheelResetRef.current);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", release);
      el.removeEventListener("touchcancel", release);
      el.removeEventListener("wheel", onWheel);
    };
  }, [containerRef, contentRef]);

  return { elasticEdge: edge };
}
