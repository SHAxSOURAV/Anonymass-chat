import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../shared/api-error";
import {
  removeRoomSession,
  saveRoomSession,
  updateRoomSessionMeta,
} from "../../shared/session-store";
import type { Participant, StoredRoomSession } from "../../shared/types";
import { captureKeyFromHash, generateRoomKey, getStoredRoomKeyB64 } from "../chat/e2ee";
import { acceptReinvite, createRoom, fetchRoomInfo, fetchRoomSession, joinRoom } from "./api";
import { generateDisplayName } from "./name-generator";
import type { RoomSessionResponse } from "./types";

function readReinviteTokenFromUrl(): string | null {
  try {
    const token = new URLSearchParams(window.location.search).get("reinvite");
    return token && token.length >= 16 ? token : null;
  } catch {
    return null;
  }
}

export type RoomViewState = "create" | "checking" | "ask_save" | "full" | "not_found" | "in_room";

function toStoredSession(resp: RoomSessionResponse): StoredRoomSession {
  return {
    room_code: resp.room_code,
    participant_id: resp.participant_id,
    display_name: resp.display_name,
    role: resp.role,
    has_lock: resp.has_lock,
    partner_name: resp.partner?.display_name,
    last_opened_at: new Date().toISOString(),
  };
}

export function buildInviteLink(roomCode: string): string {
  const base = `${window.location.origin}/r/${encodeURIComponent(roomCode)}`;
  const key = getStoredRoomKeyB64(roomCode);
  return key ? `${base}#k=${key}` : base;
}

export function useRoomSession(routeRoomCode: string | null) {
  const [view, setView] = useState<RoomViewState>(routeRoomCode ? "checking" : "create");
  const [session, setSession] = useState<StoredRoomSession | null>(null);
  const [partner, setPartner] = useState<Participant | null>(null);
  const [isFull, setIsFull] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const skipHydrateCodeRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);

    if (!routeRoomCode) {
      skipHydrateCodeRef.current = null;
      setSession(null);
      setPartner(null);
      setIsFull(false);
      setView("create");
      return;
    }

    const code = routeRoomCode.toUpperCase();
    captureKeyFromHash(code);
    const reinviteToken = readReinviteTokenFromUrl();
    if (reinviteToken) {
      setView("ask_save");
      return;
    }
    if (skipHydrateCodeRef.current === code) {
      skipHydrateCodeRef.current = null;
      return;
    }

    const hydrate = async () => {
      setView("checking");
      try {
        const snap = await fetchRoomSession(code);
        if (!active) return;
        const stored = toStoredSession(snap);
        if (snap.has_lock) {
          saveRoomSession(stored);
          updateRoomSessionMeta(code, { partner_name: snap.partner?.display_name });
        }
        setSession(stored);
        setPartner(snap.partner);
        setIsFull(snap.is_full);
        setView("in_room");
        return;
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) {
          removeRoomSession(code);
          setView("not_found");
          return;
        }
        if (err instanceof ApiError && err.status === 401) {
          removeRoomSession(code);
        }
      }

      try {
        const info = await fetchRoomInfo(code);
        if (!active) return;
        setIsFull(info.is_full);
        setView(info.is_full ? "full" : "ask_save");
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) {
          setView("not_found");
        } else {
          setError("Offline");
          setView("not_found");
        }
      }
    };

    void hydrate();
    return () => {
      active = false;
    };
  }, [routeRoomCode]);

  const handleCreate = useCallback(
    async (
      displayName: string,
      saveHistory: boolean,
      password?: string,
    ): Promise<string | null> => {
      setSubmitting(true);
      setError(null);
      try {
        const created = await createRoom({ displayName, saveHistory, password });
        await generateRoomKey(created.room_code);
        const stored = toStoredSession(created);
        if (saveHistory) {
          saveRoomSession(stored);
        } else {
          removeRoomSession(created.room_code);
        }
        skipHydrateCodeRef.current = created.room_code;
        setSession(stored);
        setPartner(created.partner);
        setIsFull(created.is_full);
        setView("in_room");
        return created.room_code;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed");
        return null;
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  const handleJoinWithChoice = useCallback(
    async (saveHistory: boolean, password?: string): Promise<boolean> => {
      if (!routeRoomCode) return false;
      setSubmitting(true);
      setError(null);
      try {
        const reinviteToken = readReinviteTokenFromUrl();
        const joined = reinviteToken
          ? await acceptReinvite({
              roomCode: routeRoomCode,
              token: reinviteToken,
              displayName: generateDisplayName(),
              saveHistory,
              password,
            })
          : await joinRoom({
              roomCode: routeRoomCode,
              displayName: generateDisplayName(),
              saveHistory,
              password,
            });
        if (reinviteToken) {
          window.history.replaceState({}, "", `/r/${joined.room_code}`);
        }
        const stored = toStoredSession(joined);
        if (saveHistory) {
          saveRoomSession(stored);
        } else {
          removeRoomSession(joined.room_code);
        }
        setSession(stored);
        setPartner(joined.partner);
        setIsFull(joined.is_full);
        setView("in_room");
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.errorCode === "ROOM_FULL") {
          setView("full");
          return false;
        }
        if (err instanceof ApiError && err.errorCode === "ROOM_NOT_FOUND") {
          setView("not_found");
          return false;
        }
        setError(err instanceof Error ? err.message : "Failed");
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [routeRoomCode],
  );

  return {
    view,
    session,
    partner,
    setPartner,
    isFull,
    setIsFull,
    error,
    submitting,
    handleCreate,
    handleJoinWithChoice,
  };
}
