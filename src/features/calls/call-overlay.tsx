import { Minimize2, Phone, PhoneOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { hapticLight } from "../../shared/feedback/haptics";
import { formatDuration } from "../media/media-helpers";
import { CallControlsDock } from "./call-controls-dock";
import { CallMiniBar } from "./call-mini-bar";
import type { CallMode, CallPhase } from "./types";
import { useAudioOutput } from "./use-audio-output";

interface CallOverlayProps {
  phase: CallPhase;
  mode: CallMode;
  peerName: string;
  micMuted: boolean;
  camOff: boolean;
  screenSharing: boolean;
  facing: "user" | "environment";
  elapsedSec: number;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onNotify: (msg: string) => void;
  onAccept: () => void;
  onReject: () => void;
  onEnd: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onFlipCamera: () => void;
  onToggleScreenShare: () => void;
}

export function CallOverlay({
  phase,
  mode,
  peerName,
  micMuted,
  camOff,
  screenSharing,
  facing,
  elapsedSec,
  localStream,
  remoteStream,
  onNotify,
  onAccept,
  onReject,
  onEnd,
  onToggleMic,
  onToggleCam,
  onFlipCamera,
  onToggleScreenShare,
}: CallOverlayProps) {
  const [minimized, setMinimized] = useState(false);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const audio = useAudioOutput(onNotify);

  useEffect(() => {
    if (phase === "idle" || phase === "incoming") {
      setMinimized(false);
      audio.setMenuOpen(false);
    }
  }, [audio.setMenuOpen, phase]);

  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
  }, [localStream]);

  if (phase === "idle") return null;

  const statusText =
    phase === "outgoing"
      ? "Calling"
      : phase === "offline"
        ? "Offline"
        : phase === "ringing"
          ? "Ringing"
          : phase === "incoming"
            ? mode === "video"
              ? "Video call"
              : "Audio call"
            : phase === "connecting"
              ? "Connecting"
              : phase === "reconnecting"
                ? "Reconnecting"
                : formatDuration(elapsedSec);

  const initial = peerName.slice(0, 1).toUpperCase();
  const isVideo = mode === "video";
  const showRemoteVideo = isVideo && Boolean(remoteStream);
  const activeEl = isVideo ? remoteVideoRef.current : remoteAudioRef.current;
  const containerClass = minimized
    ? isVideo
      ? "animate-modal-in fixed top-[max(4.75rem,calc(env(safe-area-inset-top)+4rem))] right-3 z-40 h-36 w-24 overflow-hidden rounded-2xl border border-glass-border-strong bg-canvas-deep shadow-2xl"
      : "glass-strong animate-modal-in fixed top-[max(4.5rem,calc(env(safe-area-inset-top)+3.75rem))] left-1/2 z-40 flex w-[calc(100%-1.5rem)] max-w-[390px] -translate-x-1/2 items-center justify-between gap-2 rounded-full px-3 py-2 shadow-2xl"
    : "animate-modal-in fixed inset-0 z-50 flex flex-col justify-between bg-canvas-deep";

  return (
    <section aria-label="Call" className={containerClass}>
      {showRemoteVideo ? (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
        >
          <track kind="captions" />
        </video>
      ) : (
        <>
          {remoteStream && (
            <audio ref={remoteAudioRef} autoPlay>
              <track kind="captions" />
            </audio>
          )}
          {!minimized && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-canvas">
              <div className="glass-strong flex h-24 w-24 items-center justify-center rounded-full text-3xl font-bold text-accent">
                {initial}
              </div>
              <p className="text-xl font-semibold text-ink">{peerName}</p>
            </div>
          )}
        </>
      )}

      {minimized ? (
        <CallMiniBar
          isVideo={isVideo}
          peerName={peerName}
          initial={initial}
          statusText={statusText}
          micMuted={micMuted}
          onExpand={() => setMinimized(false)}
          onToggleMic={onToggleMic}
          onEnd={onEnd}
        />
      ) : (
        <>
          <div className="relative z-10 flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="glass-strong rounded-full px-3.5 py-1.5">
              <p className="text-xs font-semibold text-ink">{peerName}</p>
              <p className="tabular-nums text-[10px] text-ink-muted">{statusText}</p>
            </div>
            {phase !== "incoming" && (
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setMinimized(true);
                  audio.setMenuOpen(false);
                }}
                aria-label="Minimize"
                title="Minimize"
                className="glass-strong flex h-10 w-10 items-center justify-center rounded-full text-ink transition active:scale-95"
              >
                <Minimize2 className="h-4.5 w-4.5" />
              </button>
            )}
          </div>

          {isVideo && localStream && phase !== "incoming" && (
            <div className="glass-strong absolute top-[max(4.5rem,calc(env(safe-area-inset-top)+3.5rem))] right-3 z-20 h-36 w-24 overflow-hidden rounded-2xl shadow-xl">
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`h-full w-full object-cover ${
                  !screenSharing && facing === "user" ? "-scale-x-100" : ""
                } ${camOff ? "opacity-0" : "opacity-100"}`}
              >
                <track kind="captions" />
              </video>
            </div>
          )}

          <div className="relative z-10 flex items-center justify-center gap-4 px-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
            {phase === "incoming" ? (
              <>
                <button
                  type="button"
                  onClick={onReject}
                  aria-label="Decline"
                  className="flex h-16 w-16 items-center justify-center rounded-full bg-danger text-white shadow-lg transition active:scale-95"
                >
                  <PhoneOff className="h-7 w-7" />
                </button>
                <button
                  type="button"
                  onClick={onAccept}
                  aria-label="Accept"
                  className="flex h-16 w-16 items-center justify-center rounded-full bg-online text-white shadow-lg transition active:scale-95"
                >
                  <Phone className="h-7 w-7" />
                </button>
              </>
            ) : (
              <CallControlsDock
                isVideo={isVideo}
                micMuted={micMuted}
                camOff={camOff}
                screenSharing={screenSharing}
                isCustomSpeaker={audio.isCustomSpeaker}
                outputs={audio.outputs}
                selectedSpeakerId={audio.selectedId}
                canSelectPrompt={audio.canSelectPrompt}
                audioMenuOpen={audio.menuOpen}
                onToggleMic={onToggleMic}
                onToggleCam={onToggleCam}
                onFlipCamera={onFlipCamera}
                onToggleScreenShare={onToggleScreenShare}
                onToggleAudioMenu={() => void audio.toggleMenu(activeEl)}
                onSelectSpeaker={(id, label) => void audio.selectDevice(activeEl, id, label)}
                onSystemPrompt={() => void audio.openSystemPrompt(activeEl)}
                onEnd={onEnd}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}
