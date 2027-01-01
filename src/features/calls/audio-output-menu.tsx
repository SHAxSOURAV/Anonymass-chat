import type { AudioOutputOption } from "./use-audio-output";

interface AudioOutputMenuProps {
  outputs: AudioOutputOption[];
  selectedId: string;
  canSelectPrompt: boolean;
  onSelect: (deviceId: string, label: string) => void;
  onSystemPrompt: () => void;
}

export function AudioOutputMenu({
  outputs,
  selectedId,
  canSelectPrompt,
  onSelect,
  onSystemPrompt,
}: AudioOutputMenuProps) {
  return (
    <div
      role="menu"
      aria-label="Audio output"
      className="glass-strong animate-modal-in absolute bottom-full left-1/2 mb-3 flex w-56 -translate-x-1/2 flex-col gap-1 rounded-2xl p-2 shadow-2xl"
    >
      {outputs.length > 0 ? (
        outputs.map((item) => {
          const active =
            item.deviceId === selectedId || (!selectedId && item.deviceId === "default");
          return (
            <button
              key={item.deviceId}
              type="button"
              role="menuitem"
              onClick={() => onSelect(item.deviceId, item.label)}
              className={`truncate rounded-xl px-3 py-2 text-left text-xs transition active:scale-[0.98] ${
                active ? "bg-accent-soft font-semibold text-accent" : "text-ink hover:bg-glass"
              }`}
            >
              {item.label}
            </button>
          );
        })
      ) : (
        <p className="px-3 py-1.5 text-center text-[11px] text-ink-muted">System audio</p>
      )}

      {outputs.length <= 1 && !canSelectPrompt && (
        <p className="px-3 pb-1 text-center text-[10px] text-ink-subtle">OS controls routing</p>
      )}

      {canSelectPrompt && (
        <button
          type="button"
          onClick={onSystemPrompt}
          className="rounded-xl border border-glass-border bg-glass px-3 py-1.5 text-center text-[11px] font-medium text-ink transition hover:bg-glass-strong active:scale-[0.98]"
        >
          Choose output
        </button>
      )}
    </div>
  );
}
