import { useCallback, useEffect, useRef, useState } from "react";
import {
  collectBaseTelemetry,
  type ParticipantTelemetry,
  subscribeTelemetryChanges,
} from "./collect-telemetry";

interface UseRoomTelemetryOptions {
  selfParticipantId: string;
  isConnected: boolean;
  sendEvent: (payload: Record<string, unknown>) => boolean;
}

export function useRoomTelemetry({
  selfParticipantId,
  isConnected,
  sendEvent,
}: UseRoomTelemetryOptions) {
  const [byParticipant, setByParticipant] = useState<Record<string, ParticipantTelemetry>>({});
  const pingMsRef = useRef<number | null>(null);
  const lastPushRef = useRef(0);

  const pushSelfTelemetry = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && now - lastPushRef.current < 2500) return;
      lastPushRef.current = now;
      const snapshot = await collectBaseTelemetry(pingMsRef.current);
      setByParticipant((prev) => ({ ...prev, [selfParticipantId]: snapshot }));
      sendEvent({ type: "telemetry.update", telemetry: snapshot });
    },
    [selfParticipantId, sendEvent],
  );

  const recordPong = useCallback(
    (sentTs: number | null) => {
      if (typeof sentTs !== "number" || !Number.isFinite(sentTs)) return;
      const rtt = Math.max(0, Math.min(60000, Math.round(Date.now() - sentTs)));
      pingMsRef.current = rtt;
      setByParticipant((prev) => {
        const curr = prev[selfParticipantId];
        if (!curr) return prev;
        return {
          ...prev,
          [selfParticipantId]: { ...curr, ping_ms: rtt, updated_at: new Date().toISOString() },
        };
      });
      void pushSelfTelemetry(false);
    },
    [pushSelfTelemetry, selfParticipantId],
  );

  const applyTelemetrySnapshot = useCallback((items: Record<string, ParticipantTelemetry>) => {
    setByParticipant((prev) => ({ ...prev, ...items }));
  }, []);

  const applyPartnerTelemetry = useCallback(
    (participantId: string, telemetry: ParticipantTelemetry) => {
      setByParticipant((prev) => ({ ...prev, [participantId]: telemetry }));
    },
    [],
  );

  const refreshNow = useCallback(() => {
    sendEvent({ type: "ping", ts: Date.now() });
    void pushSelfTelemetry(true);
  }, [pushSelfTelemetry, sendEvent]);

  useEffect(() => {
    if (!isConnected) return;
    sendEvent({ type: "ping", ts: Date.now() });
    void pushSelfTelemetry(true);
    return subscribeTelemetryChanges(() => {
      void pushSelfTelemetry(false);
    });
  }, [isConnected, pushSelfTelemetry, sendEvent]);

  return {
    telemetryByParticipant: byParticipant,
    recordPong,
    applyTelemetrySnapshot,
    applyPartnerTelemetry,
    refreshTelemetry: refreshNow,
  };
}
