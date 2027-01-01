import { useCallback, useRef, useState } from "react";
import { copyText } from "../../shared/clipboard";
import {
  getActiveEpoch,
  getStoredRoomKeyB64,
  rotateRoomKeyEpoch,
  saveRoomKeyB64,
} from "../chat/e2ee";
import {
  type EphemeralEcdhPair,
  generateEcdhPair,
  unwrapRoomKeyWithEcdh,
  wrapRoomKeyWithEcdh,
} from "../chat/ecdh";
import { createReinvite, revokeReinvite } from "./api";

interface UseReinviteHandshakeOptions {
  roomCode: string;
  sendEvent: (payload: Record<string, unknown>) => boolean;
  onNotify: (msg: string) => void;
  onReloadHistory: () => Promise<void>;
}

export function useReinviteHandshake({
  roomCode,
  sendEvent,
  onNotify,
  onReloadHistory,
}: UseReinviteHandshakeOptions) {
  const [hasPendingReinvite, setHasPendingReinvite] = useState(false);
  const ecdhPairRef = useRef<EphemeralEcdhPair | null>(null);
  const targetEpochRef = useRef<number | null>(null);

  const handleCreateAndShareReinvite = useCallback(async () => {
    try {
      const created = await createReinvite(roomCode);
      setHasPendingReinvite(true);
      const url = `${window.location.origin}/r/${encodeURIComponent(created.room_code)}?reinvite=${encodeURIComponent(created.token)}`;
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          await navigator.share({ title: "DuoChat", url });
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
        }
      }
      const ok = await copyText(url);
      if (ok) onNotify(window.isSecureContext ? "Invite copied" : "Use HTTPS");
    } catch {
      onNotify("Invite failed");
    }
  }, [onNotify, roomCode]);

  const handleRevokeReinvite = useCallback(async () => {
    try {
      await revokeReinvite(roomCode);
      setHasPendingReinvite(false);
      onNotify("Revoked");
    } catch {
      onNotify("Revoke failed");
    }
  }, [onNotify, roomCode]);

  const handleReinviteAccepted = useCallback(
    async (matched: boolean) => {
      setHasPendingReinvite(false);
      if (!matched) {
        const rotated = await rotateRoomKeyEpoch(roomCode);
        targetEpochRef.current = rotated ? rotated.epoch : null;
      } else {
        targetEpochRef.current = getActiveEpoch(roomCode);
      }
    },
    [roomCode],
  );

  const requestKeyIfMissing = useCallback(async () => {
    if (getStoredRoomKeyB64(roomCode)) return;
    try {
      const pair = await generateEcdhPair();
      ecdhPairRef.current = pair;
      sendEvent({ type: "e2ee.pubkey", pubkey: pair.publicKeyB64 });
    } catch {
      // Ignore unsupported Web Crypto environments.
    }
  }, [roomCode, sendEvent]);

  const handlePeerPubkey = useCallback(
    async (peerPubB64: string) => {
      const epoch = targetEpochRef.current ?? getActiveEpoch(roomCode);
      const roomKeyB64 = getStoredRoomKeyB64(roomCode, epoch);
      if (!roomKeyB64) return;
      try {
        const wrapped = await wrapRoomKeyWithEcdh(peerPubB64, roomKeyB64);
        sendEvent({ type: "e2ee.key_share", ...wrapped, epoch });
      } catch {
        // Ignore wrap failures.
      }
    },
    [roomCode, sendEvent],
  );

  const handleKeyShare = useCallback(
    async (payload: { pubkey: string; iv: string; wrapped: string; epoch: number }) => {
      const pair = ecdhPairRef.current;
      if (!pair) return;
      try {
        const roomKeyB64 = await unwrapRoomKeyWithEcdh(
          pair.privateKey,
          payload.pubkey,
          payload.iv,
          payload.wrapped,
        );
        saveRoomKeyB64(roomCode, roomKeyB64, payload.epoch, true);
        ecdhPairRef.current = null;
        await onReloadHistory();
      } catch {
        // Ignore malformed shares.
      }
    },
    [onReloadHistory, roomCode],
  );

  return {
    hasPendingReinvite,
    handleCreateAndShareReinvite,
    handleRevokeReinvite,
    handleReinviteAccepted,
    requestKeyIfMissing,
    handlePeerPubkey,
    handleKeyShare,
  };
}
