import { describe, expect, it } from 'vitest';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  HYBRID_ALG,
  deviceApprovalMessage,
  hybridSignedText,
  hybridPublicKeySchema,
  hybridSignatureSchema,
} from '@intafaced/contracts/device-signature';
import { fromBase64url, makeHybridKey, signHybrid } from './hybrid-key';
import { rememberStepUpBegin, signStepUpComplete } from './step-up-device';

const subtle = globalThis.crypto.subtle;

async function p256Verifies(publicKey: { x: string; y: string }, signature: string, text: string): Promise<boolean> {
  const key = await subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: publicKey.x, y: publicKey.y },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64url(signature) as BufferSource, new TextEncoder().encode(text));
}

describe('hybrid keys made in this browser', () => {
  it('signs with both halves over the alg-bound text, and each half verifies on its own', async () => {
    const made = await makeHybridKey({ preferWebCrypto: false });
    expect(hybridPublicKeySchema.parse(made.publicKey).alg).toBe(HYBRID_ALG);
    expect(made.signer.mldsa.kind).toBe('seed');
    const signature = await signHybrid(made.signer, 'hello');
    expect(hybridSignatureSchema.parse(signature).alg).toBe(HYBRID_ALG);
    const text = hybridSignedText(HYBRID_ALG, 'hello');
    expect(await p256Verifies(made.publicKey.p256, signature.p256, text)).toBe(true);
    expect(ml_dsa65.verify(fromBase64url(signature.mldsa), new TextEncoder().encode(text), fromBase64url(made.publicKey.mldsa))).toBe(true);
    // Neither half answers for the bare message: both are bound to the algorithm id.
    expect(await p256Verifies(made.publicKey.p256, signature.p256, 'hello')).toBe(false);
    expect(ml_dsa65.verify(fromBase64url(signature.mldsa), new TextEncoder().encode('hello'), fromBase64url(made.publicKey.mldsa))).toBe(
      false,
    );
  });

  it('keeps the P-256 private half out of reach unless asked for', async () => {
    const made = await makeHybridKey({ preferWebCrypto: false });
    expect(made.signer.p256.extractable).toBe(false);
    expect(made.p256Private).toBeUndefined();
  });
});

describe('the step-up signed by this device', () => {
  const challengeId = '33333333-3333-4333-8333-333333333333';
  const keyId = '44444444-4444-4444-8444-444444444444';

  it('signs a complete only when its begin asked, with the key, scope and payload the begin named', async () => {
    const asked: unknown[] = [];
    const approval = { keyId, signature: { alg: HYBRID_ALG, mldsa: 'm', p256: 'p' } } as const;
    const sign = async (request: unknown) => {
      asked.push(request);
      return approval;
    };
    const other = { challengeId: '55555555-5555-4555-8555-555555555555', totpCode: '123456' };
    expect(await signStepUpComplete(other, sign)).toBe(other);

    rememberStepUpBegin({
      challengeId: other.challengeId,
      scope: 'pay.step_up.payoutDestination.set',
      payloadHash: 'b'.repeat(64),
      device: { required: false },
    });
    expect(await signStepUpComplete(other, sign)).toBe(other);

    rememberStepUpBegin({
      challengeId,
      scope: 'bank.step_up.ramps.setWithdrawDestination',
      payloadHash: 'a'.repeat(64),
      device: { required: true, keyId, alg: HYBRID_ALG },
    });
    const signed = await signStepUpComplete({ challengeId, totpCode: '123456' }, sign);
    expect(signed).toEqual({ challengeId, totpCode: '123456', deviceApproval: approval });
    expect(asked).toEqual([{ keyId, challengeId, scope: 'bank.step_up.ramps.setWithdrawDestination', payloadHash: 'a'.repeat(64) }]);
    expect(
      deviceApprovalMessage({ keyId, challengeId, scope: 'bank.step_up.ramps.setWithdrawDestination', payloadHash: 'a'.repeat(64) }),
    ).toContain(`challenge:${challengeId}`);
  });

  it('sends the complete unsigned when this browser cannot sign, so identity refuses it with its reason', async () => {
    rememberStepUpBegin({
      challengeId,
      scope: 'trade.step_up.venue.agentConnect',
      payloadHash: 'c'.repeat(64),
      device: { required: true, keyId, alg: HYBRID_ALG },
    });
    const input = { challengeId, totpCode: '123456' };
    expect(await signStepUpComplete(input, async () => null)).toEqual(input);
    expect(
      await signStepUpComplete(input, async () => {
        throw new Error('no store');
      }),
    ).toEqual(input);
  });
});
