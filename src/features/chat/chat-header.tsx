import { ChevronLeft, Info, Search, UserPlus, Video, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { copyText } from "../../shared/clipboard";
import { hapticLight } from "../../shared/feedback/haptics";
import { isSoundEnabled, toggleSoundEnabled } from "../../shared/feedback/sound-prefs";
import { unlockAudio } from "../../shared/feedback/sounds";
import type { Participant } from "../../shared/types";
import type { CallMode } from "../calls/types";
import { StatusSubtitle } from "../presence/status-subtitle";
import type { ConnectionState } from "./types";

interface ChatHeaderProps {
  partner: Participant | null;
  connectionState: ConnectionState;
  inviteLink: string;
  showReinvite: boolean;
  onReinvite: () => void;
  onStartCall: (mode: CallMode) => void;
  onOpenSearch: () => void;
  onOpenInfo: () => void;
  onBack: () => void;
  onNotify: (msg: string) => void;
}

export function ChatHeader({
  partner,
  connectionState,
  inviteLink,
  showReinvite,
  onReinvite,
  onStartCall,
  onOpenSearch,
  onOpenInfo,
  onBack,
  onNotify,
}: ChatHeaderProps) {
  const [callMenuOpen, setCallMenuOpen] = useState(false);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundEnabled());
  const title = partner?.display_name ?? "Chat";
  const initial = title.slice(0, 1).toUpperCase();

  const handleToggleSound = () => {
    hapticLight();
    const next = toggleSoundEnabled();
    setSoundOn(next);
    if (next) unlockAudio();
    onNotify(next ? "Sound on" : "Muted");
  };

  const handleInvite = async () => {
    hapticLight();
    if (partner) {
      onReinvite();
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "DuoChat", url: inviteLink });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      }
    }
    const ok = await copyText(inviteLink);
    if (ok) onNotify(window.isSecureContext ? "Copied" : "Use HTTPS");
  };

  return (
    <header className="glass-strong z-20 flex shrink-0 items-center justify-between gap-2 border-x-0 border-t-0 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={() => {
            hapticLight();
            onBack();
          }}
          aria-label="Back"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink active:scale-95"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent ring-1 ring-accent/30">
          {initial}
        </div>

        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold text-ink">{title}</h1>
          <StatusSubtitle partner={partner} connectionState={connectionState} />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {showReinvite && (
          <button
            type="button"
            onClick={() => void handleInvite()}
            aria-label={partner ? "Add again" : "Invite"}
            title={partner ? "Add again" : "Invite"}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent-soft text-accent transition hover:bg-accent hover:text-white active:scale-95"
          >
            <UserPlus className="h-4 w-4" />
          </button>
        )}

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              hapticLight();
              setCallMenuOpen((prev) => !prev);
            }}
            aria-label="Call"
            title="Call"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-glass-border bg-glass text-ink-muted transition hover:text-ink active:scale-95"
          >
            <Video className="h-4 w-4" />
          </button>
          {callMenuOpen && (
            <div className="glass-strong animate-modal-in absolute top-11 right-0 z-30 flex flex-col gap-1 rounded-2xl p-1.5 shadow-xl">
              <button
                type="button"
                onClick={() => {
                  setCallMenuOpen(false);
                  onStartCall("video");
                }}
                className="rounded-xl px-3.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-glass active:scale-95"
              >
                Video
              </button>
              <button
                type="button"
                onClick={() => {
                  setCallMenuOpen(false);
                  onStartCall("audio");
                }}
                className="rounded-xl px-3.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-glass active:scale-95"
              >
                Audio
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            hapticLight();
            onOpenSearch();
          }}
          aria-label="Search"
          title="Search"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-glass-border bg-glass text-ink-muted transition hover:text-ink active:scale-95"
        >
          <Search className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={handleToggleSound}
          aria-label={soundOn ? "Mute" : "Unmute"}
          title={soundOn ? "Mute" : "Unmute"}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-glass-border bg-glass text-ink-muted transition hover:text-ink active:scale-95"
        >
          {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={() => {
            hapticLight();
            onOpenInfo();
          }}
          aria-label="Info"
          title="Info"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-glass-border bg-glass text-ink-muted transition hover:text-ink active:scale-95"
        >
          <Info className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
