import { useEffect } from "react";

/**
 * Syncs CSS variables (--app-height, --app-offset-top) with window.visualViewport
 * and clamps offsetTop + height strictly inside the layout viewport so bottom
 * controls (ChatComposer) can never be clipped off-screen on Android/iOS.
 */
export function useVisualViewport(): void {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    let rafId: number | null = null;
    let settleTimers: number[] = [];

    const clearSettleTimers = () => {
      for (const id of settleTimers) window.clearTimeout(id);
      settleTimers = [];
    };

    const apply = () => {
      rafId = null;
      const layoutHeight = Math.round(root.clientHeight || window.innerHeight);
      const rawHeight = Math.round(vv ? vv.height : layoutHeight);
      const rawOffsetTop = Math.round(vv ? vv.offsetTop : 0);

      // Clamp offsetTop and height so offsetTop + height <= layoutHeight always.
      const offsetTop = Math.max(0, Math.min(rawOffsetTop, Math.max(0, layoutHeight - 100)));
      const height = Math.max(100, Math.min(rawHeight, layoutHeight - offsetTop));

      root.style.setProperty("--app-height", `${height}px`);
      root.style.setProperty("--app-offset-top", `${offsetTop}px`);
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(apply);
    };

    const scheduleSettled = () => {
      schedule();
      clearSettleTimers();
      settleTimers.push(window.setTimeout(schedule, 150), window.setTimeout(schedule, 380));
    };

    const handleFocusOut = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      scheduleSettled();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") scheduleSettled();
    };

    apply();
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("orientationchange", scheduleSettled, { passive: true });
    window.addEventListener("pageshow", scheduleSettled, { passive: true });
    window.addEventListener("focusout", handleFocusOut, { passive: true });
    document.addEventListener("visibilitychange", handleVisibility, { passive: true });
    vv?.addEventListener("resize", schedule, { passive: true });
    vv?.addEventListener("scroll", schedule, { passive: true });
    vv?.addEventListener("scrollend", schedule, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      clearSettleTimers();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", scheduleSettled);
      window.removeEventListener("pageshow", scheduleSettled);
      window.removeEventListener("focusout", handleFocusOut);
      document.removeEventListener("visibilitychange", handleVisibility);
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      vv?.removeEventListener("scrollend", schedule);
    };
  }, []);
}
