import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { statusChallengeMet, statusChallengeText, statusSubscribeInputSchema } from '@intafaced/contracts/status-subscriptions';
import { failingNonce } from './status-page.mjs';

/** The nonce passes the subscribe input's own schema, so the service reaches the proof of work and refuses on it. */
const accepted = (token, nonce) =>
  statusSubscribeInputSchema.safeParse({ email: 'test@example.com', componentIds: null, challenge: { token, nonce } }).success;
const met = (token, nonce, bits) => statusChallengeMet(createHash('sha256').update(statusChallengeText(token, nonce)).digest(), bits);

describe('failingNonce', () => {
  it("refuses a token the old fixed nonce 'zzzzzzzz' happened to meet (J-support-public-07 #6, run 46289041521)", () => {
    // A token like the one that run drew: its challenge at 12 bits is met by 'zzzzzzzz', so the refusal step got a 200.
    let i = 0;
    while (!met(`TEST-token-${i}`, 'zzzzzzzz', 12)) i += 1;
    const token = `TEST-token-${i}`;
    const nonce = failingNonce(token, 12);
    expect(nonce).not.toBe('zzzzzzzz');
    expect(met(token, nonce, 12)).toBe(false);
    expect(accepted(token, nonce)).toBe(true);
  });

  it('never returns a nonce that meets the challenge, at any strength', () => {
    for (const bits of [1, 4, 12, 20]) {
      for (let t = 0; t < 200; t += 1) {
        const token = `TEST-${bits}-${t}`;
        const nonce = failingNonce(token, bits);
        expect(met(token, nonce, bits)).toBe(false);
        expect(accepted(token, nonce)).toBe(true);
      }
    }
  });
});
