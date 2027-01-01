import type { StoredRoomSession } from "./types";

const KEY_PREFIX = "duochat:room:";

function parseSession(raw: string | null): StoredRoomSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredRoomSession>;
    if (!parsed.room_code || !parsed.participant_id) {
      return null;
    }
    return {
      room_code: parsed.room_code,
      participant_id: parsed.participant_id,
      display_name: parsed.display_name ?? "Guest",
      role: parsed.role === "guest" ? "guest" : "creator",
      has_lock: Boolean(parsed.has_lock),
      partner_name: parsed.partner_name,
      last_opened_at: parsed.last_opened_at,
    };
  } catch {
    return null;
  }
}

export function saveRoomSession(session: StoredRoomSession): void {
  try {
    const next: StoredRoomSession = {
      room_code: session.room_code,
      participant_id: session.participant_id,
      display_name: session.display_name,
      role: session.role,
      has_lock: Boolean(session.has_lock),
      partner_name: session.partner_name,
      last_opened_at: session.last_opened_at ?? new Date().toISOString(),
    };
    localStorage.setItem(`${KEY_PREFIX}${session.room_code.toUpperCase()}`, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

export function loadRoomSession(roomCode: string): StoredRoomSession | null {
  try {
    return parseSession(localStorage.getItem(`${KEY_PREFIX}${roomCode.toUpperCase()}`));
  } catch {
    return null;
  }
}

export function updateRoomSessionMeta(
  roomCode: string,
  meta: { partner_name?: string; last_opened_at?: string },
): void {
  const existing = loadRoomSession(roomCode);
  if (!existing) return;
  saveRoomSession({
    ...existing,
    partner_name: meta.partner_name ?? existing.partner_name,
    last_opened_at: meta.last_opened_at ?? new Date().toISOString(),
  });
}

export function listRecentRoomSessions(): StoredRoomSession[] {
  try {
    const sessions: StoredRoomSession[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(KEY_PREFIX)) continue;
      const parsed = parseSession(localStorage.getItem(key));
      if (parsed) {
        sessions.push(parsed);
      }
    }
    return sessions.sort((a, b) => {
      const ta = a.last_opened_at ? Date.parse(a.last_opened_at) : 0;
      const tb = b.last_opened_at ? Date.parse(b.last_opened_at) : 0;
      return tb - ta;
    });
  } catch {
    return [];
  }
}

export function removeRoomSession(roomCode: string): void {
  try {
    localStorage.removeItem(`${KEY_PREFIX}${roomCode.toUpperCase()}`);
  } catch {
    // Ignore storage access errors.
  }
}

export function clearAllRoomSessions(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(KEY_PREFIX)) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors.
  }
}
