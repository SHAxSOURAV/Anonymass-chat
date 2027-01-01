import { useCallback, useEffect, useRef, useState } from "react";
import { hapticLight, hapticSuccess } from "../../shared/feedback/haptics";
import { soundError } from "../../shared/feedback/sounds";
import { buildCallSignalDeps, dispatchCallSignal } from "./call-signal-handler";
import { stopAllCallTones } from "./ringtones";
import type { CallMode, CallPhase, CallSignalEvent } from "./types";
import { useScreenShare } from "./use-screen-share";
import { useWakeLock } from "./use-wake-lock";
import {
  buildCallId,
  buildPeerConnection,
  makeCallEndPayload,
  performIceRestart,
  requestUserMediaStream,
  setTracksEnabled,
  stopStreamTracks,
  switchCameraTrack,
} from "./webrtc-helpers";

const RING_TIMEOUT_MS = 45000;

interface UseWebRtcCallOptions {
  roomCode: string;
  selfParticipantId: string;
  selfDisplayName: string;
  sendEvent: (payload: Record<string, unknown>) => boolean;
  onNotify: (msg: string) => void;
}

export function useWebRtcCall({
  roomCode,
  selfParticipantId,
  selfDisplayName,
  sendEvent,
  onNotify,
}: UseWebRtcCallOptions) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [mode, setMode] = useState<CallMode>("video");
  const [peerName, setPeerName] = useState("Partner");
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const callIdRef = useRef<string | null>(null);
  const callerInfoRef = useRef<{ id: string; name: string } | null>(null);
  const isCallerRef = useRef(false);
  const modeRef = useRef<CallMode>("video");
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const ringTimerRef = useRef<number | null>(null);
  const callStartedAtRef = useRef<number | null>(null);
  const restartAttemptedRef = useRef(false);

  useWakeLock(phase === "connecting" || phase === "active" || phase === "reconnecting");
  const screen = useScreenShare({
    getPc: () => pcRef.current,
    getLocalStream: () => localStreamRef.current,
    setLocalStream,
    setCamOff,
    onNotify,
  });
  const resetScreenShare = screen.resetScreenShare;

  const clearRingTimer = useCallback(() => {
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
  }, []);

  const cleanup = useCallback(() => {
    stopAllCallTones();
    clearRingTimer();
    resetScreenShare();
    pcRef.current?.close();
    pcRef.current = null;
    stopStreamTracks(localStreamRef.current);
    localStreamRef.current = null;
    iceQueueRef.current = [];
    callIdRef.current = null;
    callerInfoRef.current = null;
    callStartedAtRef.current = null;
    restartAttemptedRef.current = false;
    setLocalStream(null);
    setRemoteStream(null);
    setMicMuted(false);
    setCamOff(false);
    setElapsedSec(0);
    setPhase("idle");
  }, [clearRingTimer, resetScreenShare]);

  const initPc = useCallback(
    async (stream: MediaStream, callId: string) => {
      const pc = await buildPeerConnection({
        roomCode,
        callId,
        stream,
        isActivePc: (cur) => pcRef.current === cur && callIdRef.current === callId,
        onRemoteStream: setRemoteStream,
        onConnected: () => {
          restartAttemptedRef.current = false;
          clearRingTimer();
          if (callStartedAtRef.current === null) callStartedAtRef.current = Date.now();
          setPhase("active");
          hapticSuccess();
        },
        onReconnecting: (cur) => {
          setPhase("reconnecting");
          if (isCallerRef.current && !restartAttemptedRef.current) {
            restartAttemptedRef.current = true;
            void performIceRestart(cur, roomCode, callId, sendEvent).catch(() => {});
          }
        },
        sendEvent,
      });
      pcRef.current = pc;
      return pc;
    },
    [clearRingTimer, roomCode, sendEvent],
  );

  const endCall = useCallback(
    (logStatus?: "missed" | "declined" | "ended") => {
      const cid = callIdRef.current;
      if (cid) {
        sendEvent(
          makeCallEndPayload({
            callId: cid,
            mode: modeRef.current,
            logStatus,
            startedAt: callStartedAtRef.current,
            caller: callerInfoRef.current,
            selfId: selfParticipantId,
            selfName: selfDisplayName,
          }),
        );
      }
      cleanup();
    },
    [cleanup, selfDisplayName, selfParticipantId, sendEvent],
  );

  const startCall = useCallback(
    async (callMode: CallMode, targetName: string) => {
      if (phase !== "idle") return;
      hapticLight();
      modeRef.current = callMode;
      setMode(callMode);
      setPeerName(targetName);
      isCallerRef.current = true;
      const callId = buildCallId();
      callIdRef.current = callId;
      callerInfoRef.current = { id: selfParticipantId, name: selfDisplayName };
      try {
        const stream = await requestUserMediaStream(callMode, "user");
        localStreamRef.current = stream;
        setLocalStream(stream);
        setFacing("user");
        setPhase("outgoing");
        sendEvent({ type: "call.invite", call_id: callId, mode: callMode });
        clearRingTimer();
        ringTimerRef.current = window.setTimeout(() => {
          onNotify("No answer");
          endCall("missed");
        }, RING_TIMEOUT_MS);
      } catch {
        soundError();
        onNotify("Camera denied");
        cleanup();
      }
    },
    [
      cleanup,
      clearRingTimer,
      endCall,
      onNotify,
      phase,
      selfDisplayName,
      selfParticipantId,
      sendEvent,
    ],
  );

  const acceptCall = useCallback(async () => {
    const callId = callIdRef.current;
    if (!callId || phase !== "incoming") return;
    stopAllCallTones();
    hapticSuccess();
    clearRingTimer();
    try {
      const stream = await requestUserMediaStream(modeRef.current, "user");
      localStreamRef.current = stream;
      setLocalStream(stream);
      setFacing("user");
      setPhase("connecting");
      await initPc(stream, callId);
      sendEvent({ type: "call.accept", call_id: callId });
    } catch {
      soundError();
      onNotify("Camera denied");
      endCall("declined");
    }
  }, [clearRingTimer, endCall, initPc, onNotify, phase, sendEvent]);

  const toggleMic = useCallback(() => {
    setTracksEnabled(localStreamRef.current, "audio", micMuted);
    setMicMuted(!micMuted);
    hapticLight();
  }, [micMuted]);

  const toggleCam = useCallback(() => {
    setTracksEnabled(localStreamRef.current, "video", camOff);
    setCamOff(!camOff);
    hapticLight();
  }, [camOff]);

  const flipCamera = useCallback(async () => {
    if (modeRef.current !== "video" || !pcRef.current || !localStreamRef.current) return;
    const nextFacing = facing === "user" ? "environment" : "user";
    try {
      const updated = await switchCameraTrack(pcRef.current, localStreamRef.current, nextFacing);
      if (!updated) return;
      setLocalStream(updated);
      setFacing(nextFacing);
      setCamOff(false);
      hapticLight();
    } catch {
      onNotify("Switch failed");
    }
  }, [facing, onNotify]);

  const handleCallSignal = useCallback(
    (event: CallSignalEvent) =>
      dispatchCallSignal(
        event,
        buildCallSignalDeps(
          { callIdRef, callerInfoRef, isCallerRef, modeRef, localStreamRef, pcRef, iceQueueRef },
          {
            phase,
            setMode,
            setPeerName,
            setPhase,
            clearRingTimer,
            initPc,
            cleanup,
            sendEvent,
            onNotify,
          },
        ),
      ),
    [cleanup, clearRingTimer, initPc, onNotify, phase, sendEvent],
  );

  useEffect(() => {
    if (phase !== "active") return;
    const id = window.setInterval(() => {
      if (callStartedAtRef.current !== null) {
        setElapsedSec(Math.floor((Date.now() - callStartedAtRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  return {
    startCall,
    handleCallSignal,
    overlayProps: {
      phase,
      mode,
      peerName,
      micMuted,
      camOff,
      screenSharing: screen.screenSharing,
      facing,
      elapsedSec,
      localStream,
      remoteStream,
      onNotify,
      onAccept: () => void acceptCall(),
      onReject: () => {
        hapticLight();
        endCall("declined");
      },
      onEnd: () => endCall(),
      onToggleMic: toggleMic,
      onToggleCam: toggleCam,
      onFlipCamera: () => void flipCamera(),
      onToggleScreenShare: () => void screen.toggleScreenShare(),
    },
  };
}
