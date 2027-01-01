import {
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume1,
  Volume2,
} from "lucide-react";
import { AudioOutputMenu } from "./audio-output-menu";
import type { AudioOutputOption } from "./use-audio-output";

interface CallControlsDockProps {
  isVideo: boolean;
  micMuted: boolean;
  camOff: boolean;
  screenSharing: boolean;
  isCustomSpeaker: boolean;
  outputs: AudioOutputOption[];
  selectedSpeakerId: string;
  canSelectPrompt: boolean;
  audioMenuOpen: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onFlipCamera: () => void;
  onToggleScreenShare: () => void;
  onToggleAudioMenu: () => void;
  onSelectSpeaker: (deviceId: string, label: string) => void;
  onSystemPrompt: () => void;
  onEnd: () => void;
}

export function CallControlsDock({
  isVideo,
  micMuted,
  camOff,
  screenSharing,
  isCustomSpeaker,
  outputs,
  selectedSpeakerId,
  canSelectPrompt,
  audioMenuOpen,
  onToggleMic,
  onToggleCam,
  onFlipCamera,
  onToggleScreenShare,
  onToggleAudioMenu,
  onSelectSpeaker,
  onSystemPrompt,
  onEnd,
}: CallControlsDockProps) {
  return (
    <div className="relative flex items-center justify-center">
      {audioMenuOpen && (
        <AudioOutputMenu
          outputs={outputs}
          selectedId={selectedSpeakerId}
          canSelectPrompt={canSelectPrompt}
          onSelect={onSelectSpeaker}
          onSystemPrompt={onSystemPrompt}
        />
      )}
      <div className="glass-strong flex items-center gap-2.5 rounded-full px-3.5 py-2.5 shadow-2xl">
        <button
          type="button"
          onClick={onToggleMic}
          aria-label={micMuted ? "Unmute" : "Mute"}
          className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 ${
            micMuted ? "bg-white text-canvas" : "bg-glass text-ink"
          }`}
        >
          {micMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
        </button>

        <button
          type="button"
          onClick={onToggleAudioMenu}
          aria-label="Speaker"
          title="Speaker"
          className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 ${
            audioMenuOpen || isCustomSpeaker ? "bg-white text-canvas" : "bg-glass text-ink"
          }`}
        >
          {isCustomSpeaker ? <Volume2 className="h-5 w-5" /> : <Volume1 className="h-5 w-5" />}
        </button>

        {isVideo && (
          <>
            <button
              type="button"
              onClick={onToggleCam}
              aria-label={camOff ? "Camera on" : "Camera off"}
              className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 ${
                camOff ? "bg-white text-canvas" : "bg-glass text-ink"
              }`}
            >
              {camOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
            </button>
            {!screenSharing && (
              <button
                type="button"
                onClick={onFlipCamera}
                aria-label="Flip camera"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-glass text-ink transition active:scale-95"
              >
                <SwitchCamera className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleScreenShare}
              aria-label={screenSharing ? "Stop share" : "Share screen"}
              title={screenSharing ? "Stop share" : "Share screen"}
              className={`flex h-11 w-11 items-center justify-center rounded-full transition active:scale-95 ${
                screenSharing ? "bg-white text-canvas" : "bg-glass text-ink"
              }`}
            >
              {screenSharing ? (
                <MonitorOff className="h-5 w-5" />
              ) : (
                <MonitorUp className="h-5 w-5" />
              )}
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onEnd}
          aria-label="End call"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-danger text-white transition active:scale-95"
        >
          <PhoneOff className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
