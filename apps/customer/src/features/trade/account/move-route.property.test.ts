import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moveInRefusal, partnerFreeOf } from './move-route';

const ASSETS = ['USDC', 'USDT', 'EURC', 'IDRX'] as const;
const KINDS = ['primary', 'savings', 'card'] as const;

const amount = fc
  .tuple(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 999_999 }))
  .map(([int, frac]) => (frac === 0 ? String(int) : `${int}.${String(frac).padStart(6, '0')}`));

const space = fc.record({
  kind: fc.constantFrom(...KINDS),
  assetId: fc.constantFrom(...ASSETS),
  balance: amount,
  heldAt: fc.option(
    fc.record({
      label: fc.constantFrom('TEST partner bank', 'Other partner'),
      figure: fc.record({ state: fc.constantFrom('known' as const, 'stale' as const) }),
    }),
    { nil: null, freq: 4 },
  ),
});

const units = (s: string) => {
  const [int = '0', frac = ''] = s.split('.');
  return BigInt(int) * 1_000_000n + BigInt(frac.padEnd(6, '0'));
};

describe('a move in names the asset the partner holds the money in (wrong-chain-asset-route, #14284)', () => {
  // Catches: a move in whose asset the partner holds no main account in, while it holds the person's money in another
  // asset, being refused as "no figure reported" (or let through) instead of naming the asset the money is in, so the
  // person is sent a refusal with no route to move it. Examples pin one USDT-only space; the property draws any mix of
  // kinds, assets, partners, stale figures and unheld spaces, and checks the refusal and the named assets against them.
  it('refuses with the other asset exactly when the partner holds main accounts only in other assets, and names each', () => {
    fc.assert(
      fc.property(fc.array(space, { maxLength: 6 }), fc.constantFrom(...ASSETS), amount, (spaces, asset, asked) => {
        const read = partnerFreeOf(spaces, asset);
        const refusal = moveInRefusal(asked, read);
        const held = spaces.filter((s) => s.heldAt !== null);
        const main = held.find((s) => s.kind === 'primary' && s.assetId === asset);
        const others = new Set(held.filter((s) => s.kind === 'primary' && s.assetId !== asset).map((s) => s.assetId));

        if (held.length === 0 || (main && main.heldAt!.figure.state !== 'known')) {
          expect(read).toBeNull();
          expect(refusal).toBeNull();
          return;
        }
        expect(read).not.toBeNull();
        if (!main) {
          expect(refusal).toBe(others.size > 0 ? 'other_asset' : 'unreported');
          expect(read!.free).toBeNull();
        } else {
          expect(refusal).toBe(units(asked) > units(main.balance) ? 'above' : null);
          expect(read!.free).toBe(main.balance);
        }
        expect([...(read!.others ?? [])].sort()).toEqual([...others].sort());
      }),
      { numRuns: 300, seed: 14284, includeErrorInReport: true },
    );
  });
});
