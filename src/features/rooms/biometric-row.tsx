import { useEffect, useState } from "react";
import { hapticLight, hapticSuccess } from "../../shared/feedback/haptics";
import {
  fetchBiometricUnlockOptions,
  isBiometricAvailable,
  registerRoomBiometric,
  removeRoomBiometric,
} from "./webauthn";

interface BiometricRowProps {
  roomCode: string;
  open: boolean;
  hasLock: boolean;
}

export function BiometricRow({ roomCode, open, hasLock }: BiometricRowProps) {
  const [status, setStatus] = useState<"checking" | "ready" | "unavailable">("checking");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !hasLock) return;
    let active = true;
    setHint(null);
    void (async () => {
      const ok = await isBiometricAvailable();
      if (!active) return;
      if (!ok) {
        setStatus("unavailable");
        return;
      }
      setStatus("ready");
      try {
        const res = await fetchBiometricUnlockOptions(roomCode);
        if (active) setEnabled(res.has_passkey);
      } catch {
        // Ignore optional passkey check error.
      }
    })();
    return () => {
      active = false;
    };
  }, [open, hasLock, roomCode]);

  if (!hasLock) return null;

  const handleToggle = async () => {
    hapticLight();
    setBusy(true);
    setHint(null);
    try {
      if (enabled) {
        await removeRoomBiometric(roomCode);
        setEnabled(false);
      } else {
        await registerRoomBiometric(roomCode);
        setEnabled(true);
        hapticSuccess();
      }
    } catch {
      setHint("Cancelled");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass-surface flex items-center justify-between rounded-2xl px-4 py-2.5">
      <div className="flex flex-col">
        <span className="text-xs font-medium text-ink-muted">Fingerprint</span>
        {hint && <span className="text-[10px] text-danger">{hint}</span>}
      </div>
      {status === "checking" ? (
        <span className="text-[11px] text-ink-subtle">Checking</span>
      ) : status === "unavailable" ? (
        <span className="text-[11px] text-ink-subtle">Unavailable</span>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleToggle()}
          className={`text-xs font-semibold transition active:scale-95 disabled:opacity-50 ${
            enabled ? "text-danger" : "text-accent"
          }`}
        >
          {enabled ? "Remove" : "Enable"}
        </button>
      )}
    </div>
  );
}
