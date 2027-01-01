import { MessageCircle, Trash2, X } from "lucide-react";
import { hapticHeavy, hapticLight } from "../../shared/feedback/haptics";
import type { StoredRoomSession } from "../../shared/types";

import { formatUnreadBadge } from "./use-unread-counts";

interface RecentChatsSheetProps {
  open: boolean;
  rooms: StoredRoomSession[];
  unreadCounts: Record<string, number>;
  totalUnread: number;
  onClose: () => void;
  onOpenRoom: (room: StoredRoomSession) => void;
  onRemoveRoom: (roomCode: string) => void;
}

function maskRoomCode(code: string): string {
  if (code.length <= 8) return code;
  return `${code.slice(0, 4)}...${code.slice(-4)}`;
}

function formatLastOpened(iso?: string): string {
  if (!iso) return "Saved";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "Saved";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d`;
}

export function RecentChatsSheet({
  open,
  rooms,
  unreadCounts,
  totalUnread,
  onClose,
  onOpenRoom,
  onRemoveRoom,
}: RecentChatsSheetProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="History"
      className="animate-modal-in fixed inset-0 z-50 flex items-end justify-center bg-canvas-deep/75 backdrop-blur-md sm:items-center"
    >
      <div className="glass-strong flex max-h-[78dvh] w-full max-w-[430px] flex-col rounded-t-3xl border-b-0 sm:rounded-3xl sm:border-b">
        <div className="flex items-center justify-between border-b border-glass-border px-5 py-4">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-ink">History</h2>
            {totalUnread > 0 && (
              <span className="tabular-nums flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-semibold text-white">
                {formatUnreadBadge(totalUnread)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              hapticLight();
              onClose();
            }}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition hover:bg-glass hover:text-ink active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="no-scrollbar flex-1 overflow-y-auto px-3 py-3">
          {rooms.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <div className="glass-surface flex h-11 w-11 items-center justify-center rounded-2xl text-ink-subtle">
                <MessageCircle className="h-5 w-5" />
              </div>
              <p className="text-xs font-medium text-ink-muted">No chats</p>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {rooms.map((room) => {
                const title = room.partner_name ?? "Waiting";
                const initial = (room.partner_name ?? room.display_name).slice(0, 1).toUpperCase();
                const unread = unreadCounts[room.room_code.toUpperCase()] ?? 0;
                return (
                  <li
                    key={room.room_code}
                    className="glass-surface flex items-center gap-2 rounded-2xl p-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        hapticLight();
                        onOpenRoom(room);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1.5 py-1 text-left transition active:scale-[0.99]"
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent">
                        {initial}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm ${
                            unread > 0 ? "font-semibold text-ink" : "font-medium text-ink"
                          }`}
                        >
                          {title}
                        </p>
                        <p className="tabular-nums truncate text-[11px] text-ink-muted">
                          {maskRoomCode(room.room_code)} | {formatLastOpened(room.last_opened_at)}
                        </p>
                      </div>
                      {unread > 0 && (
                        <span className="tabular-nums flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-semibold text-white">
                          {formatUnreadBadge(unread)}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        hapticHeavy();
                        onRemoveRoom(room.room_code);
                      }}
                      aria-label={`Delete ${title}`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-subtle transition hover:bg-danger/15 hover:text-danger active:scale-95"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
