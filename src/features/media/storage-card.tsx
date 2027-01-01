import { useEffect, useState } from "react";
import { apiRequest } from "../../shared/api-client";
import { formatFileSize } from "./media-helpers";

interface RoomStorageStats {
  room_bytes: number;
  room_media_count: number;
  app_bytes: number;
  app_object_count: number;
  free_limit_bytes: number;
}

export function StorageCard({ roomCode, open }: { roomCode: string; open: boolean }) {
  const [stats, setStats] = useState<RoomStorageStats | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void apiRequest<RoomStorageStats>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/storage`)
      .then((data) => {
        if (active) setStats(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, roomCode]);

  if (!stats) return null;
  const pct = Math.min(100, Math.round((stats.app_bytes / stats.free_limit_bytes) * 1000) / 10);
  const remaining = Math.max(0, stats.free_limit_bytes - stats.app_bytes);
  const barTone = pct >= 85 ? "bg-danger" : pct >= 65 ? "bg-warning" : "bg-accent";

  return (
    <section className="glass-surface rounded-2xl p-4">
      <div className="mb-2.5 flex items-center justify-between">
        <p className="text-sm font-semibold text-ink">R2 Storage</p>
        <span className="tabular-nums text-[11px] font-medium text-ink-muted">{pct}% used</span>
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${barTone}`}
          style={{ width: `${Math.max(1.5, pct)}%` }}
        />
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-xl border border-glass-border bg-canvas/55 px-2.5 py-2">
          <dt className="text-[10px] font-medium text-ink-subtle">Room</dt>
          <dd className="tabular-nums mt-0.5 text-xs font-medium text-ink">
            {formatFileSize(stats.room_bytes)}
          </dd>
        </div>
        <div className="rounded-xl border border-glass-border bg-canvas/55 px-2.5 py-2">
          <dt className="text-[10px] font-medium text-ink-subtle">DuoChat</dt>
          <dd className="tabular-nums mt-0.5 text-xs font-medium text-ink">
            {formatFileSize(stats.app_bytes)}
          </dd>
        </div>
        <div className="rounded-xl border border-glass-border bg-canvas/55 px-2.5 py-2">
          <dt className="text-[10px] font-medium text-ink-subtle">Free left</dt>
          <dd className="tabular-nums mt-0.5 text-xs font-medium text-online">
            {formatFileSize(remaining)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
