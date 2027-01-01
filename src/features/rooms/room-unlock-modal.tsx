import { Eye, EyeOff, KeyRound, Loader2, ShieldAlert, X } from "lucide-react";
import { type SubmitEvent, useEffect, useState } from "react";
import { hapticError, hapticHeavy, hapticSuccess } from "../../shared/feedback/haptics";
import { soundError } from "../../shared/feedback/sounds";
import { resetRoom, unlockRoom } from "./api";
import {
  fetchBiometricUnlockOptions,
  isBiometricAvailable,
  unlockRoomWithBiometric,
} from "./webauthn";

interface RoomUnlockModalProps {
  roomCode: string;
  isModal?: boolean;
  onUnlocked: () => void;
  onWiped: () => void;
  onCancel?: () => void;
}

export function RoomUnlockModal({
  roomCode,
  isModal = false,
  onUnlocked,
  onWiped,
  onCancel,
}: RoomUnlockModalProps) {
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bioOptions, setBioOptions] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!(await isBiometricAvailable())) return;
      try {
        const res = await fetchBiometricUnlockOptions(roomCode);
        if (active && res.has_passkey && res.options) setBioOptions(res.options);
      } catch {
        // Biometric is optional; ignore lookup errors.
      }
    })();
    return () => {
      active = false;
    };
  }, [roomCode]);

  const handleBiometricUnlock = async () => {
    if (!bioOptions) return;
    setError(null);
    setSubmitting(true);
    try {
      await unlockRoomWithBiometric(roomCode, bioOptions);
      hapticSuccess();
      onUnlocked();
    } catch (err) {
      hapticError();
      soundError();
      setError(err instanceof Error ? err.message : "Biometric failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlock = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const cleaned = password.trim();
    if (!cleaned) {
      setError("Required");
      return;
    }
    setSubmitting(true);
    try {
      await unlockRoom(roomCode, cleaned);
      setPassword("");
      hapticSuccess();
      onUnlocked();
    } catch (err) {
      hapticError();
      soundError();
      setError(err instanceof Error ? err.message : "Wrong password");
    } finally {
      setSubmitting(false);
    }
  };

  const handleWipe = async () => {
    setSubmitting(true);
    setError(null);
    hapticHeavy();
    try {
      await resetRoom(roomCode);
      onWiped();
    } catch (err) {
      hapticError();
      soundError();
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setSubmitting(false);
    }
  };

  const card = confirmWipe ? (
    <div className="glass-strong animate-modal-in relative flex w-full max-w-[380px] flex-col items-center rounded-3xl p-6 text-center shadow-2xl">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/15 text-danger">
        <ShieldAlert className="h-7 w-7" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight text-ink">Delete chat?</h1>
      <p className="mt-1 text-xs font-medium text-danger">Permanent wipe</p>
      {error && <p className="mt-3 text-xs text-danger">{error}</p>}
      <button
        type="button"
        disabled={submitting}
        onClick={() => void handleWipe()}
        className="mt-5 flex h-12 w-full items-center justify-center rounded-2xl bg-danger text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-50"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Wipe"}
      </button>
      <button
        type="button"
        onClick={() => {
          setConfirmWipe(false);
          setError(null);
        }}
        className="mt-3 text-xs font-medium text-ink-muted transition hover:text-ink"
      >
        Cancel
      </button>
    </div>
  ) : (
    <form
      onSubmit={(e) => void handleUnlock(e)}
      className="glass-strong animate-modal-in relative flex w-full max-w-[380px] flex-col rounded-3xl p-6 shadow-2xl"
    >
      {isModal && onCancel && (
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close"
          className="absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink active:scale-95"
        >
          <X className="h-4 w-4" />
        </button>
      )}

      <div className="mb-5 flex flex-col items-center text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <KeyRound className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Unlock</h1>
        <p className="mt-1 text-xs text-ink-muted">Room password</p>
      </div>

      <label htmlFor="room-unlock-password" className="mb-1.5 text-xs font-medium text-ink-muted">
        Password
      </label>
      <div className="relative flex items-center">
        <input
          id="room-unlock-password"
          type={showPassword ? "text" : "password"}
          value={password}
          maxLength={64}
          autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          className="h-12 w-full rounded-2xl border border-glass-border bg-canvas/75 pr-12 pl-4 text-sm text-ink placeholder:text-ink-subtle outline-none transition focus:border-accent focus:ring-2 focus:ring-accent-ring"
        />
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          aria-label={showPassword ? "Hide" : "Show"}
          className="absolute right-3 flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:text-ink"
        >
          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>

      {error && <p className="mt-3 text-xs text-danger">{error}</p>}

      <button
        type="submit"
        disabled={submitting || !password.trim()}
        className="mt-5 flex h-12 w-full items-center justify-center rounded-2xl bg-accent text-sm font-semibold text-white transition hover:bg-accent-hover active:scale-[0.98] disabled:opacity-50"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Unlock"}
      </button>

      {bioOptions && (
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleBiometricUnlock()}
          className="mt-2.5 flex h-11 w-full items-center justify-center rounded-2xl border border-accent/40 bg-accent-soft text-sm font-medium text-accent transition hover:bg-accent hover:text-white active:scale-[0.98] disabled:opacity-50"
        >
          Fingerprint
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          setConfirmWipe(true);
          setError(null);
        }}
        className="mt-3 text-center text-xs font-medium text-ink-muted transition hover:text-danger"
      >
        Forgot password
      </button>
    </form>
  );

  if (isModal) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center bg-canvas-deep/80 px-5 backdrop-blur-md"
      >
        {card}
      </div>
    );
  }

  return <div className="flex flex-1 flex-col items-center justify-center px-6">{card}</div>;
}
