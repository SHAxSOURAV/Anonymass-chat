import { Eye, EyeOff, Loader2 } from "lucide-react";
import { type SubmitEvent, useState } from "react";
import { hapticError, hapticLight, hapticSelection } from "../../shared/feedback/haptics";
import { soundError } from "../../shared/feedback/sounds";

interface JoinSaveSheetProps {
  error: string | null;
  submitting: boolean;
  onJoin: (saveHistory: boolean, password?: string, useBiometric?: boolean) => void;
}

export function JoinSaveSheet({ error, submitting, onJoin }: JoinSaveSheetProps) {
  const [saveHistory, setSaveHistory] = useState(false);
  const [useBiometric, setUseBiometric] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);
    if (saveHistory) {
      const cleaned = password.trim();
      if (cleaned.length < 4) {
        hapticError();
        soundError();
        setLocalError("Min 4 chars");
        return;
      }
      hapticLight();
      onJoin(true, cleaned, useBiometric);
      return;
    }
    hapticLight();
    onJoin(false);
  };

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6">
      <form
        onSubmit={handleSubmit}
        className="glass-surface animate-modal-in flex w-full max-w-[340px] flex-col rounded-3xl p-5"
      >
        <div className="flex items-center justify-between">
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
            <div className="animate-msg-in mt-3.5 relative flex items-center">
              <input
                id="join-password"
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

        {(localError ?? error) && (
          <p className="mt-2.5 text-xs text-danger">{localError ?? error}</p>
        )}

        <button
          type="submit"
          disabled={submitting || (saveHistory && password.trim().length < 4)}
          className="mt-4 flex h-12 w-full items-center justify-center rounded-2xl bg-accent text-sm font-semibold text-white transition hover:bg-accent-hover active:scale-[0.98] disabled:opacity-50"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Join"}
        </button>
      </form>
    </div>
  );
}
