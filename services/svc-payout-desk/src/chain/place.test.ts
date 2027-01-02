import { DESK_CHAIN, DESK_PLACES } from '@intafaced/payout-desk-contract';
import { expect, it } from 'vitest';
import { PAYOUT_DESK } from './artifact.js';
import { CHAIN, TOKEN } from './network.js';
import { deskCodeFor, deskPlace } from './place.js';

const OURS = '0x000000000000000000000000000000000000d011';

// Catches: a contract that takes one dollar and pays out another, which would hold what it took.
it('the contract for other dollars is the same code with their address in every place, and has an address of its own', () => {
  expect(deskCodeFor(TOKEN)).toEqual({ creation: PAYOUT_DESK.creationCode, runtime: PAYOUT_DESK.runtimeCode });
  const made = deskCodeFor(OURS);
  for (const [code, circle] of [
    [made.creation, PAYOUT_DESK.creationCode],
    [made.runtime, PAYOUT_DESK.runtimeCode],
  ] as const) {
    expect(code).not.toContain(TOKEN.slice(2));
    expect(code.replaceAll(OURS.slice(2), TOKEN.slice(2))).toBe(circle);
  }
  expect(deskPlace(OURS)).toEqual(deskPlace(OURS));
  expect(deskPlace(OURS).address).not.toBe(deskPlace(TOKEN).address);
  // Where the app lets a wallet sign for it.
  expect(DESK_PLACES).toEqual({ [OURS]: deskPlace(OURS).address });
  expect(DESK_CHAIN).toBe(CHAIN.id);
  for (const wrong of ['0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000D011'] as const)
    expect(() => deskCodeFor(wrong)).toThrow('payout_desk.token_invalid');
});
