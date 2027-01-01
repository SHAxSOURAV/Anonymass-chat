/** Web Crypto AES-256-GCM E2EE with key epochs and ECDH P-256 re-invite handshake. */

import type { ChatMessage } from "../../shared/types";

const KEY_STORAGE_PREFIX = "duochat:key:";
const KEYRING_PREFIX = "duochat:keyring:";
const keyCache = new Map<string, CryptoKey>();

interface RoomKeyring {
  activeEpoch: number;
  keys: Record<string, string>;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(raw: string): Uint8Array<ArrayBuffer> {
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  const b64 = mod ? padded + "=".repeat(4 - mod) : padded;
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function canUseSubtle(): boolean {
  return typeof crypto !== "undefined" && typeof crypto.subtle !== "undefined";
}

function readKeyring(roomCode: string): RoomKeyring {
  const norm = roomCode.toUpperCase();
  try {
    const raw = localStorage.getItem(`${KEYRING_PREFIX}${norm}`);
    if (raw) {
      const parsed = JSON.parse(raw) as RoomKeyring;
      if (parsed && typeof parsed.activeEpoch === "number" && parsed.keys) return parsed;
    }
    const legacy = localStorage.getItem(`${KEY_STORAGE_PREFIX}${norm}`);
    if (legacy) return { activeEpoch: 0, keys: { "0": legacy } };
  } catch {
    // Ignore restricted storage.
  }
  return { activeEpoch: 0, keys: {} };
}

function writeKeyring(roomCode: string, ring: RoomKeyring): void {
  const norm = roomCode.toUpperCase();
  try {
    localStorage.setItem(`${KEYRING_PREFIX}${norm}`, JSON.stringify(ring));
    const active = ring.keys[String(ring.activeEpoch)];
    if (active) localStorage.setItem(`${KEY_STORAGE_PREFIX}${norm}`, active);
  } catch {
    // Ignore quota errors.
  }
}

export function getActiveEpoch(roomCode: string): number {
  return readKeyring(roomCode).activeEpoch;
}

export function getStoredRoomKeyB64(roomCode: string, epoch?: number): string | null {
  const ring = readKeyring(roomCode);
  const target = epoch ?? ring.activeEpoch;
  return ring.keys[String(target)] ?? null;
}

export function saveRoomKeyB64(roomCode: string, keyB64: string, epoch = 0, activate = true): void {
  const norm = roomCode.toUpperCase();
  keyCache.delete(`${norm}:${epoch}`);
  const ring = readKeyring(norm);
  ring.keys[String(epoch)] = keyB64;
  if (activate && epoch >= ring.activeEpoch) {
    ring.activeEpoch = epoch;
  }
  writeKeyring(norm, ring);
}

export function captureKeyFromHash(roomCode: string): string | null {
  if (typeof window === "undefined" || !window.location.hash) return null;
  const match = /[#&]k=([A-Za-z0-9_-]{40,64})/.exec(window.location.hash);
  if (!match) return null;
  saveRoomKeyB64(roomCode, match[1], 0, true);
  return match[1];
}

export async function generateRoomKey(roomCode: string, epoch = 0): Promise<string | null> {
  if (!canUseSubtle()) return null;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  const b64 = toBase64Url(raw);
  saveRoomKeyB64(roomCode, b64, epoch, true);
  keyCache.set(`${roomCode.toUpperCase()}:${epoch}`, key);
  return b64;
}

export async function rotateRoomKeyEpoch(
  roomCode: string,
): Promise<{ epoch: number; key: string } | null> {
  const nextEpoch = readKeyring(roomCode).activeEpoch + 1;
  const key = await generateRoomKey(roomCode, nextEpoch);
  return key ? { epoch: nextEpoch, key } : null;
}

export async function loadRoomCryptoKey(
  roomCode: string,
  epoch?: number,
): Promise<CryptoKey | null> {
  if (!canUseSubtle()) return null;
  const norm = roomCode.toUpperCase();
  const targetEpoch = epoch ?? readKeyring(norm).activeEpoch;
  const cacheId = `${norm}:${targetEpoch}`;
  const cached = keyCache.get(cacheId);
  if (cached) return cached;
  const b64 = getStoredRoomKeyB64(norm, targetEpoch);
  if (!b64) return null;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      fromBase64Url(b64),
      { name: "AES-GCM" },
      false,
      ["encrypt", "decrypt"],
    );
    keyCache.set(cacheId, key);
    return key;
  } catch {
    return null;
  }
}

export async function encryptTextForRoom(
  roomCode: string,
  plaintext: string,
): Promise<{ text: string; encrypted: boolean; enc_iv: string | null; key_epoch: number }> {
  const epoch = getActiveEpoch(roomCode);
  const key = await loadRoomCryptoKey(roomCode, epoch);
  if (!key) {
    return { text: plaintext, encrypted: false, enc_iv: null, key_epoch: epoch };
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded));
  return { text: toBase64Url(cipher), encrypted: true, enc_iv: toBase64Url(iv), key_epoch: epoch };
}

export async function decryptMessageForRoom(
  roomCode: string,
  msg: ChatMessage,
): Promise<ChatMessage> {
  if (!msg.encrypted || !msg.enc_iv || !msg.text) return msg;
  const key = await loadRoomCryptoKey(roomCode, msg.key_epoch ?? 0);
  if (!key) return { ...msg, text: "Encrypted message" };
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(msg.enc_iv) },
      key,
      fromBase64Url(msg.text),
    );
    return { ...msg, text: new TextDecoder().decode(plainBuf) };
  } catch {
    return { ...msg, text: "Encrypted message" };
  }
}

export async function decryptMessagesForRoom(
  roomCode: string,
  list: ChatMessage[],
): Promise<ChatMessage[]> {
  if (!list.some((m) => m.encrypted)) return list;
  return Promise.all(list.map((m) => decryptMessageForRoom(roomCode, m)));
}
