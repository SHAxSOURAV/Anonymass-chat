import { ChevronDown, ChevronUp, X } from "lucide-react";
import { hapticLight } from "../../shared/feedback/haptics";

interface SearchBarProps {
  query: string;
  matchCount: number;
  activeIndex: number;
  onChangeQuery: (value: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

export function SearchBar({
  query,
  matchCount,
  activeIndex,
  onChangeQuery,
  onPrev,
  onNext,
  onClose,
}: SearchBarProps) {
  return (
    <div className="glass-strong animate-msg-in z-20 flex shrink-0 items-center gap-1.5 border-x-0 border-t-0 px-3 py-2">
      <input
        type="search"
        value={query}
        onChange={(e) => onChangeQuery(e.target.value)}
        placeholder="Search"
        className="h-9 flex-1 rounded-2xl border border-glass-border bg-canvas/75 px-3.5 text-sm text-ink placeholder:text-ink-subtle outline-none focus:border-accent"
      />
      {query.trim().length > 0 && (
        <span className="tabular-nums px-1 text-[11px] font-medium text-ink-muted">
          {matchCount === 0 ? "0" : `${activeIndex + 1}/${matchCount}`}
        </span>
      )}
      <button
        type="button"
        disabled={matchCount === 0}
        onClick={() => {
          hapticLight();
          onPrev();
        }}
        aria-label="Previous match"
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink disabled:opacity-35"
      >
        <ChevronUp className="h-4 w-4" />
      </button>
      <button
        type="button"
        disabled={matchCount === 0}
        onClick={() => {
          hapticLight();
          onNext();
        }}
        aria-label="Next match"
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink disabled:opacity-35"
      >
        <ChevronDown className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => {
          hapticLight();
          onClose();
        }}
        aria-label="Close search"
        className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
