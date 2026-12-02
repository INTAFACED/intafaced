import { describe, expect, it } from 'vitest';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { parseAmount as amt, formatAmount } from '@intafaced/ledger-client';
import { fundingAmount, notionalQuote, planFundingSettlement, summarizeFundingPlan } from './funding-settlement.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

/**
 * The key the tick actually posts: what the ledger's door books `leg.call` under. The planner's separate `leg.key`
 * is a copy; a test that read it would pass while the posted key lost the payee id.
 */
const posted = (leg: { call: Parameters<typeof postRecipeRequest>[0] }): string => postRecipeRequest(leg.call).request.idempotencyKey;

const pos = (positionId: string, side: 'long' | 'short', userId = A) => ({
  positionId,
  userId,
  side,
  size: amt('1'),
  entryPrice: amt('50000'),
  marginAsset: 'USDT',
});

describe('funding-settlement planner', () => {
  /**
   * The ledger key is the whole safety story for a replayed tick, and until now
   * no test asserted anything about it — five tests over two double-charge
   * fixes, none of them looking at `idempotencyKey`.
   */
  it('every leg in a plan carries a distinct ledger key', () => {
    const legs = planFundingSettlement({
      periodId: 'm1:t0',
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [pos('L1', 'long'), pos('L2', 'long'), pos('S1', 'short', B), pos('S2', 'short', B)],
    });
    expect(legs).toHaveLength(4);
    expect(new Set(legs.map(posted)).size).toBe(4);
    for (const l of legs) expect(l.key).toBe(posted(l));
  });

  it('the key does not depend on row order — a reordered book plans identically', () => {
    // `opened_at` is not unique, so two positions opened in one tick had no
    // stable order between queries. Under the old loop-counter key that alone
    // re-posted the entire plan on a replay.
    const input = { periodId: 'm1:t0', marketId: 'm1', rate: '0.0001', maxAbsRate: '1' };
    const forward = planFundingSettlement({ ...input, positions: [pos('L1', 'long'), pos('S1', 'short', B), pos('S2', 'short', B)] });
    const reversed = planFundingSettlement({ ...input, positions: [pos('S2', 'short', B), pos('S1', 'short', B), pos('L1', 'long')] });

    expect(new Set(forward.map(posted))).toEqual(new Set(reversed.map(posted)));
    // One posted key per leg, or a replay's "same keys" could be fewer payments than were planned.
    expect(new Set(forward.map(posted)).size).toBe(forward.length);
  });

  it('refuses a plan whose legs would dedupe against each other', () => {
    // A duplicate position id cannot reach here today — the loader joins on two
    // primary keys — but if it ever does, the ledger would swallow the colliding
    // leg while the margin applier decrements for both, and the row and the
    // money would disagree with no error anywhere.
    expect(() =>
      planFundingSettlement({
        periodId: 'm1:t0',
        marketId: 'm1',
        rate: '0.0001',
        maxAbsRate: '1', // test fixture only — not product law (D2)
        positions: [pos('L1', 'long'), pos('S1', 'short', B), pos('S1', 'short', B)],
      }),
    ).toThrow(/distinct ledger keys/);
  });

  it('notional and funding amount scale correctly', () => {
    // 1 BTC * 50k = 50k quote notional; 1bp of period = 5 quote
    expect(notionalQuote(amt('1'), amt('50000'))).toBe(amt('50000'));
    expect(fundingAmount(amt('50000'), amt('0.0001'))).toBe(amt('5'));
  });

  /**
   * Planner honesty: handed a larger book, it plans more legs. Membership is
   * the tick's job (`freezeMembership`); this pure function must not invent a
   * filter, and must not silently drop ids it was given.
   */
  it('plans every position it is handed — membership filtering is not this module', () => {
    const periodId = 'm1:period-membership';
    const first = planFundingSettlement({
      periodId,
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [pos('L1', 'long'), pos('S1', 'short', B)],
    });
    const afterOpen = planFundingSettlement({
      periodId,
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [pos('L1', 'long'), pos('L_new', 'long'), pos('S1', 'short', B)],
    });
    expect(first).toHaveLength(1);
    expect(afterOpen.length).toBeGreaterThan(first.length);
    const firstKeys = new Set(first.map(posted));
    const newKeys = afterOpen.map(posted).filter((k) => !firstKeys.has(k));
    expect(newKeys.length).toBeGreaterThan(0);
    // Original pair still present under the same key (replay-safe for that leg).
    expect(firstKeys.has(posted(afterOpen.find((l) => l.payerPositionId === 'L1' && l.payeePositionId === 'S1')!))).toBe(true);
  });

  it('zero rate → no legs', () => {
    const legs = planFundingSettlement({
      periodId: 'm1:t0',
      marketId: 'm1',
      rate: '0',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [
        {
          positionId: 'p1',
          userId: A,
          side: 'long',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
        {
          positionId: 'p2',
          userId: B,
          side: 'short',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
      ],
    });
    expect(legs).toEqual([]);
  });

  it('positive rate: long pays short', () => {
    const legs = planFundingSettlement({
      periodId: 'm1:2026-07-31T00:00:00Z',
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [
        {
          positionId: 'plong',
          userId: A,
          side: 'long',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
        {
          positionId: 'pshort',
          userId: B,
          side: 'short',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
      ],
    });
    expect(legs).toHaveLength(1);
    expect(legs[0]!.payerPositionId).toBe('plong');
    expect(legs[0]!.payeePositionId).toBe('pshort');
    expect(formatAmount(legs[0]!.amount)).toBe('5');
    expect(postRecipeRequest(legs[0]!.call).request.reason).toBe('futures.funding.paid');
    expect(summarizeFundingPlan(legs)).toContain('1 leg');
  });

  it('negative rate: short pays long', () => {
    const legs = planFundingSettlement({
      periodId: 'm1:t1',
      marketId: 'm1',
      rate: '-0.0001',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [
        {
          positionId: 'plong',
          userId: A,
          side: 'long',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
        {
          positionId: 'pshort',
          userId: B,
          side: 'short',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
      ],
    });
    expect(legs[0]!.payerPositionId).toBe('pshort');
    expect(legs[0]!.payeePositionId).toBe('plong');
  });

  it('one-sided book → no legs', () => {
    const legs = planFundingSettlement({
      periodId: 'm1:t2',
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1', // test fixture only — not product law (D2)
      positions: [
        {
          positionId: 'plong',
          userId: A,
          side: 'long',
          size: amt('1'),
          entryPrice: amt('50000'),
          marginAsset: 'USDT',
        },
      ],
    });
    expect(legs).toEqual([]);
  });
  /**
   * C12 / BUILD-STOP D2 done bar: absurd rate cannot charge.
   * Fixture max is NOT product law — only proves refuse-before-legs.
   */
  it('rate 1000000 refuses plan — no legs (would have been 1e6 × notional)', () => {
    expect(() =>
      planFundingSettlement({
        periodId: 'm1:absurd',
        marketId: 'm1',
        rate: '1000000',
        maxAbsRate: '1',
        positions: [pos('L1', 'long'), pos('S1', 'short', B)],
      }),
    ).toThrow(expect.objectContaining({ code: 'trade.funding_rate_exceeds_max' }));
  });

  it('unset maxAbsRate refuses any non-zero rate (fail-closed)', () => {
    expect(() =>
      planFundingSettlement({
        periodId: 'm1:unbound',
        marketId: 'm1',
        rate: '0.0001',
        maxAbsRate: null,
        positions: [pos('L1', 'long'), pos('S1', 'short', B)],
      }),
    ).toThrow(expect.objectContaining({ code: 'trade.funding_rate_bound_unconfigured' }));
  });

  it('caps a payer share at its available margin pot and skips a zero-margin payer', () => {
    // 1 BTC * 50k * 0.0001 = 5 USDT owed per long; L1 has 10, L2 has 2 (capped), L3 has 0 (skipped).
    const legs = planFundingSettlement({
      periodId: 'm1:margin-cap',
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1',
      positions: [
        { ...pos('L1', 'long'), margin: amt('10') },
        { ...pos('L2', 'long'), margin: amt('2') },
        { ...pos('L3', 'long'), margin: 0n },
        { ...pos('S1', 'short', B), size: amt('2') },
        { ...pos('S2', 'short', B), size: amt('1') },
      ],
    });
    const sumFor = (payerId: string) => legs.filter((l) => l.payerPositionId === payerId).reduce((a, l) => a + l.amount, 0n);
    expect(formatAmount(sumFor('L1'))).toBe('5');
    expect(formatAmount(sumFor('L2'))).toBe('2');
    expect(sumFor('L3')).toBe(0n);
    const totalPaid = legs.reduce((a, l) => a + l.amount, 0n);
    expect(formatAmount(totalPaid)).toBe('7');
  });
});
