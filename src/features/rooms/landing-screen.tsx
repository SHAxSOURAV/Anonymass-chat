import {
  Dices,
  Eye,
  EyeOff,
  History,
  Loader2,
  Lock,
  MessageSquareLock,
  ShieldAlert,
} from "lucide-react";
import { type SubmitEvent, useState } from "react";
import { hapticError, hapticLight, hapticSelection } from "../../shared/feedback/haptics";
import { soundError } from "../../shared/feedback/sounds";
import type { StoredRoomSession } from "../../shared/types";
import { JoinSaveSheet } from "./join-save-sheet";
import { generateDisplayName } from "./name-generator";
import { RecentChatsSheet } from "./recent-chats-sheet";
import type { RoomViewState } from "./use-room-session";
import { formatUnreadBadge } from "./use-unread-counts";

interface LandingScreenProps {
  view: RoomViewState;
  recentRooms: StoredRoomSession[];
  unreadCounts: Record<string, number>;
  totalUnread: number;
  error: string | null;
  submitting: boolean;
  onCreate: (name: string, saveHistory: boolean, password?: string, useBiometric?: boolean) => void;
  onJoinWithChoice: (saveHistory: boolean, password?: string, useBiometric?: boolean) => void;
  onOpenRoom: (room: StoredRoomSession) => void;
  onRemoveRoom: (roomCode: string) => void;
  onRefreshUnread: () => void;
  onGoHome: () => void;
}

export function LandingScreen({
  view,
  recentRooms,
  unreadCounts,
  totalUnread,
  error,
  submitting,
  onCreate,
  onJoinWithChoice,
  onOpenRoom,
  onRemoveRoom,
  onRefreshUnread,
  onGoHome,
}: LandingScreenProps) {
  const [name, setName] = useState<string>(() => generateDisplayName());
  const [saveHistory, setSaveHistory] = useState(false);
  const [useBiometric, setUseBiometric] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);
    const cleaned = name.trim();
    if (!cleaned) return;
    if (saveHistory) {
      const pw = password.trim();
      if (pw.length < 4) {
        hapticError();
        soundError();
        setLocalError("Min 4 chars");
        return;
      }
      hapticLight();
      onCreate(cleaned, true, pw, useBiometric);
      return;
    }
    hapticLight();
    onCreate(cleaned, false);
  };

  if (view === "checking") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
        <Loader2 className="h-7 w-7 animate-spin text-accent" />
        <p className="text-xs text-ink-muted">Opening...</p>
      </div>
    );
  }

  if (view === "ask_save") {
    return <JoinSaveSheet error={error} submitting={submitting} onJoin={onJoinWithChoice} />;
  }

  if (view === "full" || view === "not_found") {
    const isFull = view === "full";
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6">
        <div className="glass-strong animate-modal-in flex w-full flex-col items-center rounded-3xl p-7 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/15 text-danger">
            {isFull ? <Lock className="h-7 w-7" /> : <ShieldAlert className="h-7 w-7" />}
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {isFull ? "Full" : "Invalid"}
          </h1>
          <p className="mt-1.5 text-xs text-ink-muted">
            {isFull ? "Limit reached." : "Link not found."}
          </p>
          <button
            type="button"
            onClick={onGoHome}
            className="mt-6 h-12 w-full rounded-2xl bg-accent text-sm font-semibold text-white transition active:scale-[0.98] hover:bg-accent-hover"
          >
            New chat
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-1 flex-col justify-between px-6 pt-16 pb-10">
      <button
        type="button"
        onClick={() => {
          hapticLight();
          setHistoryOpen(true);
          onRefreshUnread();
        }}
        aria-label="History"
        title="History"
        className="glass-surface absolute top-[max(1rem,env(safe-area-inset-top))] right-4 flex h-10 w-10 items-center justify-center rounded-full text-ink-muted transition hover:text-ink active:scale-95"
      >
        <History className="h-4.5 w-4.5 text-accent" />
        {totalUnread > 0 && (
          <span className="tabular-nums absolute -top-0.5 -right-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white shadow-sm">
            {formatUnreadBadge(totalUnread)}
          </span>
        )}
      </button>

      <div className="flex flex-col items-center text-center">
        <div className="glass-strong mb-5 flex h-16 w-16 items-center justify-center rounded-3xl shadow-lg">
          <MessageSquareLock className="h-8 w-8 text-accent" />
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-ink">DuoChat</h1>
        <p className="mt-1.5 text-xs text-ink-muted">Private 1-on-1</p>
      </div>

      <form onSubmit={handleSubmit} className="glass-surface rounded-3xl p-5">
        <label htmlFor="display-name" className="mb-2 block text-xs font-medium text-ink-muted">
          Name
        </label>
        <div className="flex items-center gap-2">
          <input
            id="display-name"
            type="text"
            value={name}
            maxLength={24}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            autoComplete="off"
            className="h-12 flex-1 rounded-2xl border border-glass-border bg-canvas/70 px-4 text-sm text-ink placeholder:text-ink-subtle outline-none transition focus:border-accent focus:ring-2 focus:ring-accent-ring"
          />
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              setName(generateDisplayName());
            }}
            aria-label="Shuffle"
            title="Shuffle"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-glass-border bg-glass text-ink-muted transition hover:text-ink active:scale-95"
          >
            <Dices className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-3.5 flex items-center justify-between">
          <span className="text-sm font-medium text-ink">Save</span>
          <button
            type="button"
            role="switch"
            aria-checked={saveHistory}
            aria-label="Save"
            onClick={() => {
              hapticSelection();
              setSaveHistory((prev) => !prev);
              setLocalError(null);
            }}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
              saveHistory ? "bg-accent" : "border border-glass-border bg-glass-strong"
            }`}
          >
            <span
              className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                saveHistory ? "translate-x-5.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        {saveHistory && (
          <>
            <div className="animate-msg-in relative mt-3.5 flex items-center">
              <input
                id="create-password"
                type={showPassword ? "text" : "password"}
                value={password}
                maxLength={64}
                autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="h-11 w-full rounded-2xl border border-glass-border bg-canvas/75 pr-11 pl-4 text-sm text-ink placeholder:text-ink-subtle outline-none transition focus:border-accent focus:ring-2 focus:ring-accent-ring"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide" : "Show"}
                className="absolute right-2.5 flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:text-ink"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <div className="animate-msg-in mt-3 flex items-center justify-between">
              <span className="text-xs font-medium text-ink-muted">Fingerprint</span>
              <button
                type="button"
                role="switch"
                aria-checked={useBiometric}
                aria-label="Fingerprint"
                onClick={() => {
                  hapticSelection();
                  setUseBiometric((prev) => !prev);
                }}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  useBiometric ? "bg-accent" : "border border-glass-border bg-glass-strong"
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white transition-transform ${
                    useBiometric ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </>
        )}

        {(localError ?? error) && <p className="mt-3 text-xs text-danger">{localError ?? error}</p>}

        <button
          type="submit"
          disabled={submitting || !name.trim() || (saveHistory && password.trim().length < 4)}
          className="mt-4 flex h-12 w-full items-center justify-center rounded-2xl bg-accent text-sm font-semibold text-white transition hover:bg-accent-hover active:scale-[0.98] disabled:opacity-50"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create"}
        </button>

        <p className="mt-3 text-center text-[11px] text-ink-subtle">2 max</p>
      </form>

      <RecentChatsSheet
        open={historyOpen}
        rooms={recentRooms}
        unreadCounts={unreadCounts}
        totalUnread={totalUnread}
        onClose={() => setHistoryOpen(false)}
        onOpenRoom={(room) => {
          setHistoryOpen(false);
          onOpenRoom(room);
        }}
        onRemoveRoom={onRemoveRoom}
      />
    </div>
  );
}
