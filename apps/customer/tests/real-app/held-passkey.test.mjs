import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { heldPasskey } from './held-passkey.mjs';

// intafaced#13248: J-p2p-01 #6 confirmed a change with the seller's TEST passkey, then failed before it wrote the counter
// back; #8 restored the older counter, and identity refused its release as auth.webauthn_invalid (a counter that does
// not move on). A held passkey now hands each new counter to `keep` as it signs.

// svc-identity's WebAuthn helpers, as far as the held passkey uses them: the counter is all identity's check reads here.
const w = {
  buildClientDataJSON: (fields) => Buffer.from(JSON.stringify(fields)),
  buildAuthenticatorData: ({ counter }) => Buffer.from(`auth:${counter}`),
  b64urlEncode: (bytes) => Buffer.from(bytes).toString('base64url'),
};
const origin = 'http://localhost:3210';
const counterOf = (answer) => Number(Buffer.from(answer.response.authenticatorData, 'base64url').toString().split(':')[1]);

/** Identity's rule for one credential: an answer is taken only when its counter is past the one it last took. */
function identity(start) {
  let seen = start;
  return (answer) => {
    const counter = counterOf(answer);
    if (counter <= seen) throw new Error('auth.webauthn_invalid');
    seen = counter;
  };
}

function savedKey(signCount) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    credentialId: Buffer.from('TEST-credential').toString('base64url'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    signCount,
  };
}

describe('heldPasskey', () => {
  it('keeps the new counter as each answer is signed, so a step that fails after a confirmation leaves the next step past it', async () => {
    const takes = identity(2);
    let state = { sellerPasskey: savedKey(2) };
    const keep = (saved) => (state = { ...state, sellerPasskey: saved });

    // Step #6: the seller confirms a change, then the step fails before its end.
    const step6 = async () => {
      const passkey = heldPasskey(w, state.sellerPasskey, { origin, keep });
      takes(await passkey.assertion('change-1'));
      throw new Error('the step failed after the confirmed change');
    };
    await expect(step6()).rejects.toThrow('after the confirmed change');
    expect(state.sellerPasskey.signCount).toBe(3);

    // Step #8: the release, answered from what the journey's state holds, is taken.
    const release = heldPasskey(w, state.sellerPasskey, { origin, keep });
    const answer = await release.assertion('release-1');
    expect(counterOf(answer)).toBe(4);
    expect(() => takes(answer)).not.toThrow();
    expect(state.sellerPasskey.signCount).toBe(4);
  });

  it('without keep, a restored counter from before a failed step is refused: the failure #13248 kept', async () => {
    const takes = identity(2);
    const saved = savedKey(2);
    takes(await heldPasskey(w, saved, { origin }).assertion('change-1'));
    const stale = await heldPasskey(w, saved, { origin }).assertion('release-1');
    expect(() => takes(stale)).toThrow('auth.webauthn_invalid');
  });

  it('keeps the count before the answer leaves, and saved() reports the same count', async () => {
    const kept = [];
    const passkey = heldPasskey(w, savedKey(7), { origin, keep: (saved) => kept.push(saved.signCount) });
    await passkey.assertion('a');
    await passkey.assertion('b');
    expect(kept).toEqual([8, 9]);
    expect(passkey.saved().signCount).toBe(9);
  });
});
