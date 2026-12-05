/**
 * The passkeys of the post-quantum account, made and used on the signing page alone (J-wallet-27). A passkey can't sign
 * post-quantum itself; its WebAuthn PRF extension answers a secret only it can make, after the person's own check, and the
 * post-quantum key is derived from that secret in this page's worker.
 */
export type PasskeyFailure =
  /** Cancelled, timed out, or the same passkey as before. */
  | 'passkey'
  /** The passkey was made and answers no PRF secret, so it can make no post-quantum key. */
  | 'no_prf'
  /** This browser makes no passkeys here. */
  | 'unsupported';
export type PasskeyResult = { ok: true; id: ArrayBuffer; publicKey: string } | { ok: false; failure: PasskeyFailure };

const PRF_INPUT = new TextEncoder().encode('INTAFACED post-quantum account v1');
const TIMEOUT_MS = 60_000;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function derive(secret: ArrayBuffer): Promise<string> {
  const worker = new Worker(new URL('./pq-key.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<string>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<string>) => resolve(event.data);
    worker.onerror = () => reject(new Error('the key could not be made'));
    worker.postMessage(secret, [secret]);
  }).finally(() => worker.terminate());
}

/**
 * Makes a passkey and the post-quantum public key it derives. The secret is asked for again after the passkey is made, the
 * way every later approval asks, so a passkey that answers only while it is being made is refused here and not later.
 */
export async function makePqPasskey(label: string, others: readonly ArrayBuffer[]): Promise<PasskeyResult> {
  if (!window.isSecureContext || !window.PublicKeyCredential) return { ok: false, failure: 'unsupported' };
  try {
    const made = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'INTAFACED signing' },
        user: { id: random(16), name: label, displayName: label },
        challenge: random(32),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        excludeCredentials: others.map((id) => ({ type: 'public-key' as const, id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: TIMEOUT_MS,
        extensions: { prf: {} },
      },
    });
    if (!(made instanceof PublicKeyCredential)) return { ok: false, failure: 'passkey' };
    if (made.getClientExtensionResults().prf?.enabled !== true) return { ok: false, failure: 'no_prf' };
    const used = await navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: made.rawId }],
        userVerification: 'required',
        timeout: TIMEOUT_MS,
        extensions: { prf: { eval: { first: PRF_INPUT } } },
      },
    });
    const secret = used instanceof PublicKeyCredential ? used.getClientExtensionResults().prf?.results?.first : undefined;
    if (!(secret instanceof ArrayBuffer)) return { ok: false, failure: 'no_prf' };
    return { ok: true, id: made.rawId, publicKey: await derive(secret) };
  } catch {
    return { ok: false, failure: 'passkey' };
  }
}
