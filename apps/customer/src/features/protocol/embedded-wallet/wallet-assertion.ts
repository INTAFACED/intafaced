/** Asks the person's passkey to confirm one thing. It comes with what signs, after the page stands. */
import { base64url } from '../../session/plain';
import { passkeysWork, WEBAUTHN_TIMEOUT_MS, type ClientResult, type WalletAssertion } from './provider-client';

function bytes(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
}

export async function assertWalletPasskey(challenge: string, allowCredentials: readonly string[]): Promise<ClientResult<WalletAssertion>> {
  if (!passkeysWork()) return { ok: false, failure: 'unsupported' };
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: bytes(challenge),
        allowCredentials: allowCredentials.map((id) => ({ type: 'public-key' as const, id: bytes(id) })),
        userVerification: 'required',
        timeout: WEBAUTHN_TIMEOUT_MS,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse))
      return { ok: false, failure: 'passkey' };
    const r = credential.response;
    return {
      ok: true,
      data: {
        credentialId: base64url(credential.rawId),
        clientDataJSON: base64url(r.clientDataJSON),
        authenticatorData: base64url(r.authenticatorData),
        signature: base64url(r.signature),
      },
    };
  } catch {
    return { ok: false, failure: 'passkey' };
  }
}
