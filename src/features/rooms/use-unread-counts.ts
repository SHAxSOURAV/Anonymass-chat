import { useCallback, useEffect, useMemo, useState } from "react";
import type { StoredRoomSession } from "../../shared/types";
import { fetchUnreadCounts } from "./api";

export function formatUnreadBadge(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function useUnreadCounts(rooms: StoredRoomSession[], active: boolean) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [totalUnread, setTotalUnread] = useState(0);

  const codesKey = useMemo(
    () =>
      rooms
        .map((r) => r.room_code.toUpperCase())
        .sort()
        .join(","),
    [rooms],
  );

  const refreshUnread = useCallback(async () => {
    if (!codesKey) {
      setCounts({});
      setTotalUnread(0);
      return;
    }
    try {
      const data = await fetchUnreadCounts(codesKey.split(","));
      setCounts(data.counts);
      setTotalUnread(data.total_unread);
    } catch {
      // Keep last known counts on transient network failure.
    }
  }, [codesKey]);

  useEffect(() => {
    if (!active) return;
    void refreshUnread();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshUnread();
      }
    };
    window.addEventListener("focus", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onVisibility);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, refreshUnread]);

  return { counts, totalUnread, refreshUnread };
}
