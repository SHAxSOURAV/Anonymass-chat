/** Ephemeral Web Crypto ECDH P-256 key wrap/unwrap for zero-plaintext E2EE handshakes. */

import { fromBase64Url, toBase64Url } from "./e2ee";

export interface EphemeralEcdhPair {
  privateKey: CryptoKey;
  publicKeyB64: string;
}

export async function generateEcdhPair(): Promise<EphemeralEcdhPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, [
    "deriveKey",
  ]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { privateKey: pair.privateKey, publicKeyB64: toBase64Url(rawPub) };
}

async function deriveAesKey(privateKey: CryptoKey, peerPubB64: string): Promise<CryptoKey> {
  const peerPub = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(peerPubB64),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  return crypto.subtle.deriveKey(
    { name: "ECDH", public: peerPub },
    privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function wrapRoomKeyWithEcdh(
  peerPubB64: string,
  roomKeyB64: string,
): Promise<{ pubkey: string; iv: string; wrapped: string }> {
  const ephemeral = await generateEcdhPair();
  const aesKey = await deriveAesKey(ephemeral.privateKey, peerPubB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(roomKeyB64);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, plain),
  );
  return {
    pubkey: ephemeral.publicKeyB64,
    iv: toBase64Url(iv),
    wrapped: toBase64Url(cipher),
  };
}

export async function unwrapRoomKeyWithEcdh(
  ourPrivateKey: CryptoKey,
  senderPubB64: string,
  ivB64: string,
  wrappedB64: string,
): Promise<string> {
  const aesKey = await deriveAesKey(ourPrivateKey, senderPubB64);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(ivB64) },
    aesKey,
    fromBase64Url(wrappedB64),
  );
  return new TextDecoder().decode(plainBuf);
}
