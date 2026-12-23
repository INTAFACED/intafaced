import { describe, expect, it } from 'vitest';
import { compare, parseAmount } from '@intafaced/ledger-client/money';
import { PERP_MAX_DECIMALS, priceProblem, SPOT_MAX_DECIMALS, unit } from '@intafaced/venue-hyperliquid';
import { venueBoundPrice } from './venue-price.js';

const a = parseAmount;

describe('venueBoundPrice: every computed worst price is one the venue takes', () => {
  it('across perp and spot markets of every size precision, caps from 1 to 500 bps, both sides', () => {
    for (const kind of ['perpetual', 'spot'] as const) {
      for (let sz = 0; sz <= 5; sz += 1) {
        const tick = unit((kind === 'spot' ? SPOT_MAX_DECIMALS : PERP_MAX_DECIMALS) - sz);
        for (const ref of ['62432', '3012.34', '10', '1.2345', '0.012345', '99999', '123456']) {
          if (a(ref) % tick !== 0n) continue;
          for (const bps of [1n, 5n, 50n, 500n]) {
            for (const side of ['buy', 'sell'] as const) {
              const reference = a(ref);
              const one = a('10000');
              const ratio = a(bps.toString());
              const moved = side === 'buy' ? (reference * (one + ratio)) / one : (reference * (one - ratio)) / one;
              const out = venueBoundPrice(side, { moved, reference, tick });
              const label = `${kind} sz ${sz} ${ref} ${bps}bps ${side} → ${out}`;
              expect(priceProblem(out, sz, kind), label).toBeNull();
              expect(compare(out, reference) * (side === 'buy' ? 1 : -1), label).toBeGreaterThan(0);
            }
          }
        }
      }
    }
  });
});
