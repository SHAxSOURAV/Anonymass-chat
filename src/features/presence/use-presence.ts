import { useEffect, useRef } from "react";

const BLUR_GRACE_MS = 8000;

interface UsePresenceOptions {
  enabled: boolean;
  sendVisibility: (isVisible: boolean) => void;
  onForegroundReturn: () => void;
}

export function usePresence({
  enabled,
  sendVisibility,
  onForegroundReturn,
}: UsePresenceOptions): void {
  const graceTimerRef = useRef<number | null>(null);
  const lastSentRef = useRef<boolean>(true);

  useEffect(() => {
    if (!enabled) return;

    const clearTimer = () => {
      if (graceTimerRef.current !== null) {
        window.clearTimeout(graceTimerRef.current);
        graceTimerRef.current = null;
      }
    };

    const markActive = () => {
      clearTimer();
      if (!lastSentRef.current) {
        lastSentRef.current = true;
        sendVisibility(true);
      }
      onForegroundReturn();
    };

    const scheduleAway = () => {
      if (graceTimerRef.current !== null || !lastSentRef.current) {
        return;
      }
      graceTimerRef.current = window.setTimeout(() => {
        graceTimerRef.current = null;
        if (document.visibilityState === "hidden" || !document.hasFocus()) {
          lastSentRef.current = false;
          sendVisibility(false);
        }
      }, BLUR_GRACE_MS);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        markActive();
      } else {
        scheduleAway();
      }
    };

    window.addEventListener("focus", markActive);
    window.addEventListener("blur", scheduleAway);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearTimer();
      window.removeEventListener("focus", markActive);
      window.removeEventListener("blur", scheduleAway);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, sendVisibility, onForegroundReturn]);
}
