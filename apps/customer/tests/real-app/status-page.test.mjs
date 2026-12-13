import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { statusChallengeMet, statusChallengeText, statusSubscribeInputSchema } from '@intafaced/contracts/status-subscriptions';
import { failingNonce, uptimeCell } from './status-page.mjs';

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

describe('uptimeCell', () => {
  // Catches: a step that reads the strip's last cell as "today's reading" turning red whenever the run crosses midnight
  // UTC between recording and reading; only a run at that minute shows it, so no other test or check sees it.
  it("finds the reading's own UTC day, not the strip's last cell, across midnight (J-support-public-07 #3, run 49041306352)", () => {
    // That run's reading was taken at 23:59:34 UTC and the page read at 00:00:06 the next day: the last cell, 2026-12-13,
    // was empty, and the reading sat on 2026-12-12.
    expect(uptimeCell('2026-12-12T23:59:34.000Z')).toBe('li[title^="2026-12-12:"]');
    expect(uptimeCell('2026-12-13T00:00:06.000Z')).toBe('li[title^="2026-12-13:"]');
  });
});
