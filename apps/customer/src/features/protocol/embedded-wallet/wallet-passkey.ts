/** Makes the person's passkey, and asks it to confirm one thing. It comes with what signs, after the page stands. */
import type { EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import { isAppWithoutPasskeys } from '../../../shared/passkeys-here';
import { base64url } from '../../session/plain';
import type { ClientResult, WalletAssertion } from './provider-client';

const WEBAUTHN_TIMEOUT_MS = 60_000;

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
type Transport = NonNullable<EmbeddedWalletPasskey['registration']>['transports'][number];
const TRANSPORTS: readonly string[] = ['ble', 'internal', 'nfc', 'usb', 'hybrid', 'smart-card'] satisfies readonly Transport[];
const isTransport = (t: string): t is Transport => TRANSPORTS.includes(t);
const passkeysWork = () =>
  typeof window !== 'undefined' && window.isSecureContext && !!window.PublicKeyCredential && !!navigator.credentials;

const noneHere = () => ({ ok: false, failure: isAppWithoutPasskeys() ? 'no_passkeys' : 'unsupported' }) as const;

/** `but`: the ones that open it already. A device that holds one of them is no second way in. */
export async function createWalletPasskey(but: readonly string[] = []): Promise<ClientResult<EmbeddedWalletPasskey>> {
  if (!passkeysWork()) return noneHere();
  try {
    const challenge = random(32);
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'INTAFACED wallet' },
        user: { id: random(16), name: 'wallet', displayName: 'Your wallet' },
        challenge,
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: but.map((id) => ({ type: 'public-key' as const, id: bytes(id) })),
        attestation: 'none',
        timeout: WEBAUTHN_TIMEOUT_MS,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAttestationResponse))
      return { ok: false, failure: 'passkey' };
    const publicKey = credential.response.getPublicKey();
    if (!publicKey || credential.response.getPublicKeyAlgorithm() !== -7) return { ok: false, failure: 'unsupported' };
    const transports = (credential.response.getTransports?.() ?? []).filter(isTransport);
    return {
      ok: true,
      data: {
        credentialId: base64url(credential.rawId),
        publicKey: base64url(publicKey),
        algorithm: -7,
        registration: {
          challenge: base64url(challenge.buffer),
          clientDataJson: base64url(credential.response.clientDataJSON),
          attestationObject: base64url(credential.response.attestationObject),
          transports,
        },
      },
    };
  } catch (err) {
    // External (WebAuthn): that device holds one of `but`, and its owner has shown that it is them.
    const isHere = but.length > 0 && err instanceof DOMException && err.name === 'InvalidStateError';
    return { ok: false, failure: isHere ? 'passkey_here' : 'passkey' };
  }
}

function bytes(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
}

export async function assertWalletPasskey(challenge: string, allowCredentials: readonly string[]): Promise<ClientResult<WalletAssertion>> {
  if (!passkeysWork()) return noneHere();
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
