import { useCallback, useEffect, useState } from "react";
import { ChatScreen } from "./features/chat/chat-screen";
import { leaveRoomHistory } from "./features/rooms/api";
import { LandingScreen } from "./features/rooms/landing-screen";
import { RoomUnlockModal } from "./features/rooms/room-unlock-modal";
import { useRoomSession } from "./features/rooms/use-room-session";
import { useUnreadCounts } from "./features/rooms/use-unread-counts";
import { registerRoomBiometric } from "./features/rooms/webauthn";
import { hapticSuccess } from "./shared/feedback/haptics";
import { MobileShell } from "./shared/mobile-shell";
import { listRecentRoomSessions, loadRoomSession, removeRoomSession } from "./shared/session-store";
import { Toast } from "./shared/toast";
import type { StoredRoomSession } from "./shared/types";

const UNLOCK_PREFIX = "duochat:unlocked:";

function parseRoomCodeFromPath(pathname: string): string | null {
  const match = /^\/r\/([A-Za-z0-9]{4,32})\/?$/.exec(pathname);
  return match ? match[1].toUpperCase() : null;
}

function isRoomTabUnlocked(code: string): boolean {
  try {
    return sessionStorage.getItem(`${UNLOCK_PREFIX}${code.toUpperCase()}`) === "1";
  } catch {
    return false;
  }
}

function markRoomTabUnlocked(code: string): void {
  try {
    sessionStorage.setItem(`${UNLOCK_PREFIX}${code.toUpperCase()}`, "1");
  } catch {
    // Ignore restricted sessionStorage errors.
  }
}

export function App() {
  const [routeRoomCode, setRouteRoomCode] = useState<string | null>(() =>
    parseRoomCodeFromPath(window.location.pathname),
  );
  const [recentRooms, setRecentRooms] = useState<StoredRoomSession[]>(() =>
    listRecentRoomSessions(),
  );
  const [unlockTargetCode, setUnlockTargetCode] = useState<string | null>(() => {
    const initial = parseRoomCodeFromPath(window.location.pathname);
    if (initial) {
      const saved = loadRoomSession(initial);
      if (saved?.has_lock && !isRoomTabUnlocked(initial)) {
        return initial;
      }
    }
    return null;
  });
  const [historyUnlockCode, setHistoryUnlockCode] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((curr) => (curr === message ? null : curr));
    }, 2400);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRouteRoomCode(parseRoomCodeFromPath(window.location.pathname));
      setRecentRooms(listRecentRoomSessions());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, "", path);
    setRouteRoomCode(parseRoomCodeFromPath(path));
    setRecentRooms(listRecentRoomSessions());
  }, []);

  // Avoid fetching or joining the room while waiting for its unlock password.
  const activeRoomCode = unlockTargetCode ? null : routeRoomCode;
  const room = useRoomSession(activeRoomCode);
  const unread = useUnreadCounts(recentRooms, room.view !== "in_room" && !unlockTargetCode);

  const handleCreate = useCallback(
    async (
      displayName: string,
      saveHistory: boolean,
      password?: string,
      useBiometric?: boolean,
    ) => {
      const code = await room.handleCreate(displayName, saveHistory, password);
      if (code) {
        hapticSuccess();
        markRoomTabUnlocked(code);
        window.history.pushState({}, "", `/r/${code}`);
        setRouteRoomCode(code);
        setRecentRooms(listRecentRoomSessions());
        if (saveHistory && useBiometric) {
          void registerRoomBiometric(code)
            .then(() => notify("Fingerprint on"))
            .catch(() => notify("Enable in Info"));
        }
      }
    },
    [notify, room],
  );

  const handleJoinWithChoice = useCallback(
    async (saveHistory: boolean, password?: string, useBiometric?: boolean) => {
      const ok = await room.handleJoinWithChoice(saveHistory, password);
      if (ok && routeRoomCode) {
        hapticSuccess();
        markRoomTabUnlocked(routeRoomCode);
        setRecentRooms(listRecentRoomSessions());
        if (saveHistory && useBiometric) {
          void registerRoomBiometric(routeRoomCode)
            .then(() => notify("Fingerprint on"))
            .catch(() => notify("Enable in Info"));
        }
      }
    },
    [notify, room, routeRoomCode],
  );

  const handleOpenFromHistory = useCallback(
    (entry: StoredRoomSession) => {
      if (entry.has_lock) {
        setHistoryUnlockCode(entry.room_code);
        return;
      }
      navigate(`/r/${entry.room_code}`);
    },
    [navigate],
  );

  const handleRemoveRoom = useCallback(
    (code: string) => {
      void leaveRoomHistory(code).catch(() => {});
      removeRoomSession(code);
      setRecentRooms(listRecentRoomSessions());
      notify("Removed");
    },
    [notify],
  );

  const handleWipedRoom = useCallback(
    (code: string) => {
      removeRoomSession(code);
      setRecentRooms(listRecentRoomSessions());
      setUnlockTargetCode(null);
      setHistoryUnlockCode(null);
      navigate("/");
      notify("Deleted");
    },
    [navigate, notify],
  );

  const handleFatalAuth = useCallback(() => {
    if (routeRoomCode) {
      removeRoomSession(routeRoomCode);
      setRecentRooms(listRecentRoomSessions());
    }
    notify("Expired");
    navigate("/");
  }, [navigate, notify, routeRoomCode]);

  return (
    <MobileShell>
      <Toast message={toast} />
      {unlockTargetCode ? (
        <RoomUnlockModal
          roomCode={unlockTargetCode}
          onUnlocked={() => {
            markRoomTabUnlocked(unlockTargetCode);
            setUnlockTargetCode(null);
          }}
          onWiped={() => handleWipedRoom(unlockTargetCode)}
        />
      ) : room.view === "in_room" && room.session ? (
        <ChatScreen
          session={room.session}
          initialPartner={room.partner}
          initialUnreadCount={unread.counts[room.session.room_code.toUpperCase()] ?? 0}
          onBack={() => {
            navigate("/");
            void unread.refreshUnread();
          }}
          onNotify={notify}
          onFatalAuth={handleFatalAuth}
        />
      ) : (
        <LandingScreen
          view={room.view}
          recentRooms={recentRooms}
          unreadCounts={unread.counts}
          totalUnread={unread.totalUnread}
          error={room.error}
          submitting={room.submitting}
          onCreate={(name, saveHistory, password, useBiometric) =>
            void handleCreate(name, saveHistory, password, useBiometric)
          }
          onJoinWithChoice={(saveHistory, password, useBiometric) =>
            void handleJoinWithChoice(saveHistory, password, useBiometric)
          }
          onOpenRoom={handleOpenFromHistory}
          onRemoveRoom={handleRemoveRoom}
          onRefreshUnread={() => void unread.refreshUnread()}
          onGoHome={() => navigate("/")}
        />
      )}

      {historyUnlockCode && (
        <RoomUnlockModal
          roomCode={historyUnlockCode}
          isModal
          onCancel={() => setHistoryUnlockCode(null)}
          onUnlocked={() => {
            const target = historyUnlockCode;
            markRoomTabUnlocked(target);
            setHistoryUnlockCode(null);
            navigate(`/r/${target}`);
          }}
          onWiped={() => handleWipedRoom(historyUnlockCode)}
        />
      )}
    </MobileShell>
  );
}
