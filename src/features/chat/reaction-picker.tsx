import { Check, Heart, Laugh, ThumbsUp } from "lucide-react";
import { hapticSelection } from "../../shared/feedback/haptics";
import type { ReactionKey } from "../../shared/types";

export const REACTION_OPTIONS: Array<{
  key: ReactionKey;
  label: string;
  Icon: typeof ThumbsUp;
}> = [
  { key: "like", label: "Like", Icon: ThumbsUp },
  { key: "love", label: "Love", Icon: Heart },
  { key: "laugh", label: "Laugh", Icon: Laugh },
  { key: "ok", label: "Ok", Icon: Check },
];

interface ReactionPickerProps {
  isOwn: boolean;
  activeReaction: string | null;
  onSelect: (reaction: ReactionKey | null) => void;
}

export function ReactionPicker({ isOwn, activeReaction, onSelect }: ReactionPickerProps) {
  return (
    <div
      className={`glass-strong animate-modal-in absolute -top-11 z-30 flex items-center gap-1 rounded-full px-1.5 py-1 shadow-xl ${
        isOwn ? "right-0" : "left-0"
      }`}
    >
      {REACTION_OPTIONS.map(({ key, label, Icon }) => {
        const selected = activeReaction === key;
        return (
          <button
            key={key}
            type="button"
            aria-label={label}
            onClick={(e) => {
              e.stopPropagation();
              hapticSelection();
              onSelect(selected ? null : key);
            }}
            className={`flex h-7 w-7 items-center justify-center rounded-full transition active:scale-90 ${
              selected ? "bg-accent text-white" : "text-ink-muted hover:bg-glass hover:text-ink"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        );
      })}
    </div>
  );
}

interface ReactionChipsProps {
  reactions: Record<string, string>;
  isOwn: boolean;
  selfParticipantId: string;
  onToggle: (reaction: ReactionKey | null) => void;
}

export function ReactionChips({
  reactions,
  isOwn,
  selfParticipantId,
  onToggle,
}: ReactionChipsProps) {
  const entries = Object.entries(reactions);
  if (entries.length === 0) return null;

  const grouped = new Map<string, number>();
  for (const [, key] of entries) {
    grouped.set(key, (grouped.get(key) ?? 0) + 1);
  }
  const myReaction = reactions[selfParticipantId] ?? null;

  return (
    <div className={`mt-1 flex flex-wrap gap-1 ${isOwn ? "justify-end" : "justify-start"}`}>
      {Array.from(grouped.entries()).map(([key, count]) => {
        const option = REACTION_OPTIONS.find((o) => o.key === key);
        if (!option) return null;
        const { Icon } = option;
        const active = myReaction === key;
        return (
          <button
            key={key}
            type="button"
            aria-label={option.label}
            onClick={(e) => {
              e.stopPropagation();
              hapticSelection();
              onToggle(active ? null : option.key);
            }}
            className={`tabular-nums flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition active:scale-95 ${
              active
                ? "border-accent/50 bg-accent-soft text-accent"
                : "border-glass-border bg-glass-strong text-ink-muted"
            }`}
          >
            <Icon className="h-3 w-3" />
            {count > 1 && <span>{count}</span>}
          </button>
        );
      })}
    </div>
  );
}
