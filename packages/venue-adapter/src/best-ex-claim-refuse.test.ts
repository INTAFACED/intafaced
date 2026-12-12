import { describe, expect, it } from 'vitest';
import { BEST_EX_CLAIM_UNSET, refuseBestExClaim } from './best-ex-claim-refuse.js';

const UNSET_DETAIL = 'owner best-ex law is unset — refusing rather than claiming best execution';

function expectRefused(verdict: ReturnType<typeof refuseBestExClaim>): void {
  expect(verdict.ok).toBe(false);
  if (verdict.ok) return;
  expect(verdict.reason).toBe('best_ex_unset');
  expect(verdict.code).toBe(BEST_EX_CLAIM_UNSET);
  expect(verdict.detail).toBe(UNSET_DETAIL);
}

describe('refuseBestExClaim — Q/R named refuse', () => {
  it.each([
    ['claim flag', { claim: true }],
    ['kind best-ex', { kind: 'best-ex' }],
    ['kind best_execution', { kind: 'best_execution' }],
    ['kind sor', { kind: 'sor' }],
    ['kind smart-route', { kind: 'smart-route' }],
    ['kind we-found-the-best-price', { kind: 'we-found-the-best-price' }],
    ['copy best execution', { copy: 'This is best execution.' }],
    ['copy we found the best price', { copy: 'We found the best price.' }],
    ['copy smart-route', { copy: 'smart-route across venues' }],
  ] as const)('%s without owner law refuses', (_label, input) => {
    expectRefused(refuseBestExClaim(input));
  });

  it.each([undefined, null, false, '', '  ', 'false', '0', 'off', 'unset', 'invented'] as const)(
    'owner law %j is unset — refuse the claim',
    (law) => {
      expectRefused(refuseBestExClaim({ claim: true, ownerBestExLaw: law }));
    },
  );

  it('boolean true is not a named owner law and does not seal the claim', () => {
    expect(refuseBestExClaim({ claim: true, ownerBestExLaw: true })).toEqual({
      ok: false,
      reason: 'best_ex_unset',
      code: BEST_EX_CLAIM_UNSET,
      detail: UNSET_DETAIL,
    });
  });
});
