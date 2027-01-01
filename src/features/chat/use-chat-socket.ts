import { useCallback, useEffect, useRef, useState } from "react";
import { buildWsUrl } from "../../shared/config";
import type { ConnectionState, ServerWsEvent } from "./types";

const HEARTBEAT_INTERVAL_MS = 15000;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 10000;
const FATAL_CLOSE_CODES = new Set([4401, 4404]);

interface UseChatSocketOptions {
  roomCode: string;
  onEvent: (event: ServerWsEvent) => void;
  onReconnect: () => void;
  onFatalClose: (code: number) => void;
}

export function useChatSocket({
  roomCode,
  onEvent,
  onReconnect,
  onFatalClose,
}: UseChatSocketOptions) {
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const wsRef = useRef<WebSocket | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const hasConnectedOnceRef = useRef(false);
  const unmountedRef = useRef(false);

  const onEventRef = useRef(onEvent);
  const onReconnectRef = useRef(onReconnect);
  const onFatalCloseRef = useRef(onFatalClose);
  onEventRef.current = onEvent;
  onReconnectRef.current = onReconnect;
  onFatalCloseRef.current = onFatalClose;

  const clearTimers = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current) return;
    if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) return;

    clearTimers();
    setConnectionState(hasConnectedOnceRef.current ? "reconnecting" : "connecting");

    const ws = new WebSocket(buildWsUrl(roomCode));
    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current) {
        ws.close();
        return;
      }
      const isReconnect = hasConnectedOnceRef.current;
      hasConnectedOnceRef.current = true;
      retryCountRef.current = 0;
      setConnectionState("open");

      pingTimerRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
        }
      }, HEARTBEAT_INTERVAL_MS);

      if (isReconnect) {
        onReconnectRef.current();
      }
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ServerWsEvent;
        onEventRef.current(parsed);
      } catch {
        // Ignore malformed frames safely.
      }
    };

    ws.onclose = (event) => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      clearTimers();
      if (unmountedRef.current) {
        setConnectionState("closed");
        return;
      }
      if (FATAL_CLOSE_CODES.has(event.code)) {
        setConnectionState("closed");
        onFatalCloseRef.current(event.code);
        return;
      }
      setConnectionState("reconnecting");
      const attempt = retryCountRef.current;
      retryCountRef.current += 1;
      const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 1.8 ** attempt);
      const jitter = Math.floor(Math.random() * 250);
      retryTimerRef.current = window.setTimeout(connect, delay + jitter);
    };

    ws.onerror = () => {
      // onclose handles backoff scheduling.
    };
  }, [clearTimers, roomCode]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();

    const handleOnline = () => {
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        retryCountRef.current = 0;
        connect();
      }
    };

    window.addEventListener("online", handleOnline);
    return () => {
      unmountedRef.current = true;
      window.removeEventListener("online", handleOnline);
      clearTimers();
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [clearTimers, connect]);

  const sendEvent = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  const reconnectNow = useCallback(() => {
    if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
      retryCountRef.current = 0;
      connect();
    }
  }, [connect]);

  return { connectionState, sendEvent, reconnectNow };
}
