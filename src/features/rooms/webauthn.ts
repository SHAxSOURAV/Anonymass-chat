import { apiRequest } from "../../shared/api-client";

interface UnlockOptionsResponse {
  has_passkey: boolean;
  options: Record<string, unknown> | null;
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function prepareCreationOptions(raw: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const opts = structuredClone(raw) as unknown as PublicKeyCredentialCreationOptions & {
    challenge: string | ArrayBuffer;
    user: { id: string | ArrayBuffer; name: string; displayName: string };
    excludeCredentials?: Array<{
      id: string | ArrayBuffer;
      type: PublicKeyCredentialType;
      transports?: AuthenticatorTransport[];
    }>;
  };
  return {
    ...opts,
    challenge:
      typeof opts.challenge === "string" ? base64UrlToBytes(opts.challenge) : opts.challenge,
    user: {
      ...opts.user,
      id: typeof opts.user.id === "string" ? base64UrlToBytes(opts.user.id) : opts.user.id,
    },
    excludeCredentials: opts.excludeCredentials?.map((c) => ({
      ...c,
      id: typeof c.id === "string" ? base64UrlToBytes(c.id) : c.id,
    })),
  };
}

function prepareRequestOptions(raw: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const opts = structuredClone(raw) as unknown as PublicKeyCredentialRequestOptions & {
    challenge: string | ArrayBuffer;
    allowCredentials?: Array<{
      id: string | ArrayBuffer;
      type: PublicKeyCredentialType;
      transports?: AuthenticatorTransport[];
    }>;
  };
  return {
    ...opts,
    challenge:
      typeof opts.challenge === "string" ? base64UrlToBytes(opts.challenge) : opts.challenge,
    allowCredentials: opts.allowCredentials?.map((c) => ({
      ...c,
      id: typeof c.id === "string" ? base64UrlToBytes(c.id) : c.id,
    })),
  };
}

function serializeRegistration(cred: PublicKeyCredential): Record<string, unknown> {
  const resp = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bytesToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: bytesToBase64Url(resp.clientDataJSON),
      attestationObject: bytesToBase64Url(resp.attestationObject),
      transports: typeof resp.getTransports === "function" ? resp.getTransports() : ["internal"],
    },
    clientExtensionResults: cred.getClientExtensionResults(),
  };
}

function serializeAssertion(cred: PublicKeyCredential): Record<string, unknown> {
  const resp = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bytesToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: bytesToBase64Url(resp.clientDataJSON),
      authenticatorData: bytesToBase64Url(resp.authenticatorData),
      signature: bytesToBase64Url(resp.signature),
      userHandle: resp.userHandle ? bytesToBase64Url(resp.userHandle) : null,
    },
    clientExtensionResults: cred.getClientExtensionResults(),
  };
}

interface PublicKeyCredentialWithCapabilities {
  getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
  isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
}

/**
 * Checks biometric platform authenticator support per Context7 MDN WebAuthn docs:
 * prefers Level 3 `getClientCapabilities()` and falls back to
 * `isUserVerifyingPlatformAuthenticatorAvailable()`.
 */
export async function isBiometricAvailable(): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined"
  ) {
    return false;
  }
  const pkc = PublicKeyCredential as unknown as PublicKeyCredentialWithCapabilities;
  if (typeof pkc.getClientCapabilities === "function") {
    try {
      const caps = await pkc.getClientCapabilities();
      if (typeof caps.userVerifyingPlatformAuthenticator === "boolean") {
        return caps.userVerifyingPlatformAuthenticator;
      }
    } catch {
      // Fall through to legacy capability check.
    }
  }
  if (typeof pkc.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
    try {
      return await pkc.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      return false;
    }
  }
  return false;
}

export async function fetchBiometricUnlockOptions(
  roomCode: string,
): Promise<UnlockOptionsResponse> {
  return apiRequest<UnlockOptionsResponse>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/webauthn/unlock/options`,
    { method: "POST" },
  );
}

export async function registerRoomBiometric(roomCode: string): Promise<void> {
  const { options } = await apiRequest<{ options: Record<string, unknown> }>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/webauthn/register/options`,
    { method: "POST" },
  );
  const created = await navigator.credentials.create({
    publicKey: prepareCreationOptions(options),
  });
  if (!(created instanceof PublicKeyCredential)) {
    throw new Error("Biometric cancelled");
  }
  await apiRequest<{ enabled: boolean }>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/webauthn/register/verify`,
    { method: "POST", body: { credential: serializeRegistration(created) } },
  );
}

export async function unlockRoomWithBiometric(
  roomCode: string,
  options: Record<string, unknown>,
): Promise<void> {
  const assertion = await navigator.credentials.get({
    publicKey: prepareRequestOptions(options),
  });
  if (!(assertion instanceof PublicKeyCredential)) {
    throw new Error("Biometric cancelled");
  }
  await apiRequest<{ unlocked: boolean }>(
    `/api/v1/rooms/${encodeURIComponent(roomCode)}/webauthn/unlock/verify`,
    { method: "POST", body: { credential: serializeAssertion(assertion) } },
  );
}

export async function removeRoomBiometric(roomCode: string): Promise<void> {
  await apiRequest<{ removed: boolean }>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/webauthn`, {
    method: "DELETE",
  });
}
