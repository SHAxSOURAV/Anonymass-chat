import type { Participant } from "./types";

export interface PresenceDisplay {
  label: string;
  isActiveNow: boolean;
}

export function formatPresenceStatus(
  partner: Participant | null,
  nowMs: number = Date.now(),
): PresenceDisplay {
  if (!partner) {
    return { label: "Waiting", isActiveNow: false };
  }
  if (partner.is_online && partner.is_visible) {
    return { label: "Active", isActiveNow: true };
  }
  const seenMs = Date.parse(partner.last_seen);
  if (Number.isNaN(seenMs)) {
    return { label: "Recently", isActiveNow: false };
  }
  const diffSec = Math.max(0, Math.floor((nowMs - seenMs) / 1000));
  if (diffSec < 60) {
    return { label: "Just now", isActiveNow: false };
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return { label: `${diffMin}m ago`, isActiveNow: false };
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return { label: `${diffHours}h ago`, isActiveNow: false };
  }
  const diffDays = Math.floor(diffHours / 24);
  return { label: `${diffDays}d ago`, isActiveNow: false };
}

export function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatDaySeparator(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  if (sameDay) {
    return "Today";
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return "Yesterday";
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}
