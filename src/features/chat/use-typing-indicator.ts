import { useCallback, useEffect, useRef, useState } from "react";

const OUTGOING_IDLE_MS = 2000;
const INCOMING_CLEAR_MS = 2500;

export function useTypingIndicator(sendEvent: (payload: Record<string, unknown>) => boolean) {
  const [partnerTyping, setPartnerTyping] = useState(false);
  const outgoingTimerRef = useRef<number | null>(null);
  const incomingTimerRef = useRef<number | null>(null);
  const sentTypingRef = useRef(false);

  const stopSendingTyping = useCallback(() => {
    if (outgoingTimerRef.current !== null) {
      window.clearTimeout(outgoingTimerRef.current);
      outgoingTimerRef.current = null;
    }
    if (sentTypingRef.current) {
      sentTypingRef.current = false;
      sendEvent({ type: "typing.update", is_typing: false });
    }
  }, [sendEvent]);

  const notifyTyping = useCallback(() => {
    if (!sentTypingRef.current) {
      sentTypingRef.current = true;
      sendEvent({ type: "typing.update", is_typing: true });
    }
    if (outgoingTimerRef.current !== null) {
      window.clearTimeout(outgoingTimerRef.current);
    }
    outgoingTimerRef.current = window.setTimeout(stopSendingTyping, OUTGOING_IDLE_MS);
  }, [sendEvent, stopSendingTyping]);

  const handlePartnerTypingEvent = useCallback((isTyping: boolean) => {
    if (incomingTimerRef.current !== null) {
      window.clearTimeout(incomingTimerRef.current);
      incomingTimerRef.current = null;
    }
    if (!isTyping) {
      setPartnerTyping(false);
      return;
    }
    setPartnerTyping(true);
    incomingTimerRef.current = window.setTimeout(() => {
      setPartnerTyping(false);
      incomingTimerRef.current = null;
    }, INCOMING_CLEAR_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (outgoingTimerRef.current !== null) window.clearTimeout(outgoingTimerRef.current);
      if (incomingTimerRef.current !== null) window.clearTimeout(incomingTimerRef.current);
    };
  }, []);

  return {
    partnerTyping,
    notifyTyping,
    stopSendingTyping,
    handlePartnerTypingEvent,
  };
}
