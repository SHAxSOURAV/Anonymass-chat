import { apiRequest } from "../../shared/api-client";
import type { CallMode, IceConfigResponse } from "./types";

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:443"] },
];

export async function fetchIceServers(roomCode: string): Promise<RTCIceServer[]> {
  try {
    const cfg = await apiRequest<IceConfigResponse>(
      `/api/v1/rooms/${encodeURIComponent(roomCode)}/call/ice`,
      { method: "POST" },
    );
    if (cfg.ice_servers.length > 0) return cfg.ice_servers;
  } catch {
    // Fall back to Cloudflare public STUN if endpoint fails transiently.
  }
  return FALLBACK_ICE_SERVERS;
}

export async function requestUserMediaStream(
  callMode: CallMode,
  facing: "user" | "environment",
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera unavailable");
  }
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
    video:
      callMode === "video"
        ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }
        : false,
  });
}

export async function flushIceCandidates(
  pc: RTCPeerConnection,
  queue: RTCIceCandidateInit[],
): Promise<void> {
  while (queue.length > 0) {
    const cand = queue.shift();
    if (!cand) continue;
    try {
      await pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch {
      // Ignore stale ICE candidates.
    }
  }
}

export async function switchCameraTrack(
  pc: RTCPeerConnection,
  localStream: MediaStream,
  nextFacing: "user" | "environment",
): Promise<MediaStream | null> {
  const fresh = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: nextFacing, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  const newTrack = fresh.getVideoTracks()[0];
  if (!newTrack) return null;
  const sender = pc.getSenders().find((s) => s.track?.kind === "video");
  if (sender) await sender.replaceTrack(newTrack);
  for (const old of localStream.getVideoTracks()) {
    old.stop();
    localStream.removeTrack(old);
  }
  localStream.addTrack(newTrack);
  return new MediaStream(localStream.getTracks());
}

export async function performIceRestart(
  pc: RTCPeerConnection,
  roomCode: string,
  callId: string,
  sendEvent: (payload: Record<string, unknown>) => boolean,
): Promise<void> {
  const fresh = await fetchIceServers(roomCode);
  const cfg = pc.getConfiguration();
  cfg.iceServers = fresh;
  pc.setConfiguration(cfg);
  pc.restartIce();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  sendEvent({ type: "call.offer", call_id: callId, sdp: offer, restart: true });
}

interface BuildPcOptions {
  roomCode: string;
  callId: string;
  stream: MediaStream;
  isActivePc: (pc: RTCPeerConnection) => boolean;
  onRemoteStream: (stream: MediaStream) => void;
  onConnected: () => void;
  onReconnecting: (pc: RTCPeerConnection) => void;
  sendEvent: (payload: Record<string, unknown>) => boolean;
}

export async function buildPeerConnection(opts: BuildPcOptions): Promise<RTCPeerConnection> {
  const iceServers = await fetchIceServers(opts.roomCode);
  const pc = new RTCPeerConnection({ iceServers });
  for (const track of opts.stream.getTracks()) pc.addTrack(track, opts.stream);

  const remote = new MediaStream();
  opts.onRemoteStream(remote);
  pc.addEventListener("track", (ev) => {
    for (const track of ev.streams[0]?.getTracks() ?? [ev.track]) {
      if (!remote.getTracks().some((t) => t.id === track.id)) remote.addTrack(track);
    }
    opts.onRemoteStream(new MediaStream(remote.getTracks()));
  });

  pc.addEventListener("icecandidate", (ev) => {
    if (ev.candidate && opts.isActivePc(pc)) {
      opts.sendEvent({ type: "call.ice", call_id: opts.callId, candidate: ev.candidate.toJSON() });
    }
  });

  const handleState = () => {
    if (!opts.isActivePc(pc)) return;
    if (pc.connectionState === "connected") opts.onConnected();
    else if (pc.connectionState === "disconnected" || pc.connectionState === "failed") {
      opts.onReconnecting(pc);
    }
  };

  pc.addEventListener("connectionstatechange", handleState);
  pc.addEventListener("iceconnectionstatechange", () => {
    if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
      handleState();
    }
  });
  return pc;
}

export function stopStreamTracks(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export function setTracksEnabled(
  stream: MediaStream | null,
  kind: "audio" | "video",
  enabled: boolean,
): void {
  const tracks =
    kind === "audio" ? (stream?.getAudioTracks() ?? []) : (stream?.getVideoTracks() ?? []);
  for (const t of tracks) t.enabled = enabled;
}

export function buildCallId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`;
}

export function makeCallEndPayload(params: {
  callId: string;
  mode: CallMode;
  logStatus?: "missed" | "declined" | "ended";
  startedAt: number | null;
  caller: { id: string; name: string } | null;
  selfId: string;
  selfName: string;
}): Record<string, unknown> {
  const duration =
    params.startedAt !== null ? Math.max(0, Math.round((Date.now() - params.startedAt) / 1000)) : 0;
  return {
    type: params.logStatus === "declined" ? "call.reject" : "call.end",
    call_id: params.callId,
    mode: params.mode,
    log_status: params.logStatus ?? (duration > 0 ? "ended" : "missed"),
    duration_seconds: duration,
    caller_id: params.caller?.id ?? params.selfId,
    caller_name: params.caller?.name ?? params.selfName,
  };
}
