import { createHash, createPrivateKey, sign } from 'node:crypto';

/**
 * A TEST passkey held here, answering identity's step-up challenges, from what `saved()` returned (credential id, PKCS#8
 * key, how far its counter has gone), for the relying party at `origin` (the stack's PASSKEY_ORIGIN). `w` is svc-identity's
 * own WebAuthn helpers (p2p.mjs loads them from its build). No stack import here, so a unit test reaches it alone.
 *
 * Identity refuses an answer whose counter is not past the one it last saw (`auth.webauthn_invalid`), so a later step
 * must start from the counter this one reached. With `keep`, each answer hands the new count to `keep` as it is signed,
 * before it is sent: a step that fails after a confirmation still leaves the next step the right counter.
 */
export function heldPasskey(w, saved, { origin, keep = null }) {
  const privateKey = createPrivateKey({ key: Buffer.from(saved.privateKey, 'base64'), format: 'der', type: 'pkcs8' });
  const rpID = new URL(origin).hostname;
  const credId = Buffer.from(saved.credentialId, 'base64url');
  let counter = saved.signCount;
  const current = () => ({ credentialId: saved.credentialId, privateKey: saved.privateKey, signCount: counter });
  return {
    /** What a later step needs to answer with this passkey: the TEST key and how far its counter has gone. */
    saved: current,
    async assertion(challengeText) {
      counter += 1;
      keep?.(current());
      const data = w.buildClientDataJSON({ type: 'webauthn.get', challenge: challengeText, origin });
      const auth = w.buildAuthenticatorData({ rpID, counter });
      const signature = sign('SHA256', Buffer.concat([auth, createHash('sha256').update(data).digest()]), {
        key: privateKey,
        dsaEncoding: 'der',
      });
      return {
        id: w.b64urlEncode(credId),
        rawId: w.b64urlEncode(credId),
        type: 'public-key',
        response: {
          clientDataJSON: w.b64urlEncode(data),
          authenticatorData: w.b64urlEncode(auth),
          signature: w.b64urlEncode(signature),
        },
      };
    },
  };
}
