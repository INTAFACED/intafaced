import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { BEST_EX_CLAIM_UNSET, copyClaimsBestEx, refuseBestExClaim } from './best-ex-claim-refuse.js';
import { buildExecutionReport } from './execution-report.js';
import { explainRoute, planRoute } from './router.js';
import type { LiquiditySource } from './source.js';

const UNSET_DETAIL = 'owner best-ex law is unset — refusing rather than claiming best execution';


describe('refuseBestExClaim — Q/R named refuse', () => {



  it('boolean true is not a named owner law and does not seal the claim', () => {
    expect(refuseBestExClaim({ claim: true, ownerBestExLaw: true })).toEqual({
      ok: false,
      reason: 'best_ex_unset',
      code: BEST_EX_CLAIM_UNSET,
      detail: UNSET_DETAIL,
    });
  });


});

const AT = new Date('2026-08-12T00:00:00.000Z');

function venue(id: string, price: string, amount: string): LiquiditySource {
  return {
    id,
    kind: 'external-cex',
    capabilities: ['quote'],
    health: () => ({ healthy: true, latencyMs: 10, lastUpdate: AT }),
    markets: async () => [],
    quote: async (req) => ({
      venueId: id,
      symbol: req.symbol,
      side: req.side,
      amount: parseAmount(amount),
      price: parseAmount(price),
      feeBps: 10,
      expiresAt: new Date('2026-08-12T01:00:00.000Z'),
    }),
    orderBook: async () => ({}) as never,
    submit: async () => ({}) as never,
  };
}

describe('live ranker is not a best-ex stamp', () => {
  it('explainRoute and the execution report never claim best-ex or a best price, filled, split, short or empty', async () => {
    const request = (amount: string) => ({ symbol: 'BTC/USDT', side: 'buy' as const, amount: parseAmount(amount) });
    const plans = [
      await planRoute(request('1'), [venue('a', '30000', '1')], { now: AT }),
      await planRoute(request('2'), [venue('a', '30000', '1'), venue('b', '30010', '1')], { now: AT }),
      await planRoute(request('10'), [venue('a', '30000', '1')], { now: AT }),
      await planRoute(request('1'), [], { now: AT }),
    ];
    expect(plans.map((p) => p.legs.length)).toEqual([1, 2, 1, 0]);
    for (const plan of plans) {
      const explained = explainRoute(plan);
      const report = JSON.stringify(buildExecutionReport(plan));
      expect(copyClaimsBestEx(explained), explained).toBe(false);
      expect(copyClaimsBestEx(report), report).toBe(false);
      expect(explained.toLowerCase()).not.toMatch(/we found the best price|best[- ]?execution/);
      expect(report.toLowerCase()).not.toMatch(/best[- ]?execution/);
    }
  });
});
