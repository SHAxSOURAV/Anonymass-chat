import { hapticReceive } from "../../shared/feedback/haptics";
import { startIncomingRingtone, startRingbackTone, stopAllCallTones } from "./ringtones";
import type { CallMode, CallPhase, CallSignalEvent } from "./types";
import { flushIceCandidates } from "./webrtc-helpers";

export interface CallSignalRefs {
  callIdRef: { current: string | null };
  callerInfoRef: { current: { id: string; name: string } | null };
  isCallerRef: { current: boolean };
  modeRef: { current: CallMode };
  localStreamRef: { current: MediaStream | null };
  pcRef: { current: RTCPeerConnection | null };
  iceQueueRef: { current: RTCIceCandidateInit[] };
}

export interface CallSignalDeps {
  phase: CallPhase;
  getCallId: () => string | null;
  setCallId: (id: string) => void;
  setCallerInfo: (info: { id: string; name: string }) => void;
  setIsCaller: (val: boolean) => void;
  setMode: (mode: CallMode) => void;
  setPeerName: (name: string) => void;
  setPhase: (phase: CallPhase) => void;
  getLocalStream: () => MediaStream | null;
  getPc: () => RTCPeerConnection | null;
  iceQueue: RTCIceCandidateInit[];
  clearRingTimer: () => void;
  initPc: (stream: MediaStream, callId: string) => Promise<RTCPeerConnection>;
  cleanup: () => void;
  sendEvent: (payload: Record<string, unknown>) => boolean;
  onNotify: (msg: string) => void;
}

export function buildCallSignalDeps(
  refs: CallSignalRefs,
  extra: Pick<
    CallSignalDeps,
    | "phase"
    | "setMode"
    | "setPeerName"
    | "setPhase"
    | "clearRingTimer"
    | "initPc"
    | "cleanup"
    | "sendEvent"
    | "onNotify"
  >,
): CallSignalDeps {
  return {
    ...extra,
    getCallId: () => refs.callIdRef.current,
    setCallId: (id) => {
      refs.callIdRef.current = id;
    },
    setCallerInfo: (info) => {
      refs.callerInfoRef.current = info;
    },
    setIsCaller: (val) => {
      refs.isCallerRef.current = val;
    },
    setMode: (nextMode) => {
      refs.modeRef.current = nextMode;
      extra.setMode(nextMode);
    },
    getLocalStream: () => refs.localStreamRef.current,
    getPc: () => refs.pcRef.current,
    iceQueue: refs.iceQueueRef.current,
  };
}

export async function dispatchCallSignal(
  event: CallSignalEvent,
  deps: CallSignalDeps,
): Promise<void> {
  const pc = deps.getPc();
  switch (event.type) {
    case "call.invite":
      if (deps.phase !== "idle") {
        deps.sendEvent({ type: "call.reject", call_id: event.call_id });
        return;
      }
      deps.setCallId(event.call_id);
      deps.setCallerInfo({ id: event.sender_id, name: event.sender_name });
      deps.setIsCaller(false);
      deps.setMode(event.mode);
      deps.setPeerName(event.sender_name);
      deps.setPhase("incoming");
      deps.sendEvent({ type: "call.ringing", call_id: event.call_id });
      hapticReceive(true);
      startIncomingRingtone();
      return;
    case "call.delivery":
      if (event.call_id !== deps.getCallId()) return;
      if (!event.delivered && deps.phase === "outgoing") {
        deps.setPhase("offline");
      }
      return;
    case "call.ringing":
      if (event.call_id !== deps.getCallId()) return;
      if (deps.phase === "outgoing" || deps.phase === "offline") {
        deps.setPhase("ringing");
        startRingbackTone();
      }
      return;
    case "call.accept": {
      const local = deps.getLocalStream();
      if (event.call_id !== deps.getCallId() || !local) return;
      stopAllCallTones();
      deps.clearRingTimer();
      deps.setPhase("connecting");
      const created = await deps.initPc(local, event.call_id);
      const offer = await created.createOffer();
      await created.setLocalDescription(offer);
      deps.sendEvent({ type: "call.offer", call_id: event.call_id, sdp: offer });
      return;
    }
    case "call.offer": {
      if (event.call_id !== deps.getCallId() || !pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(event.sdp));
      await flushIceCandidates(pc, deps.iceQueue);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      deps.sendEvent({ type: "call.answer", call_id: event.call_id, sdp: answer });
      return;
    }
    case "call.answer":
      if (event.call_id !== deps.getCallId() || !pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(event.sdp));
      await flushIceCandidates(pc, deps.iceQueue);
      return;
    case "call.ice":
      if (event.call_id !== deps.getCallId()) return;
      if (pc?.remoteDescription) {
        await pc.addIceCandidate(new RTCIceCandidate(event.candidate)).catch(() => {});
      } else {
        deps.iceQueue.push(event.candidate);
      }
      return;
    case "call.reject":
      if (event.call_id !== deps.getCallId()) return;
      deps.onNotify("Declined");
      deps.cleanup();
      return;
    case "call.end":
      if (event.call_id === deps.getCallId()) deps.cleanup();
      return;
  }
}
