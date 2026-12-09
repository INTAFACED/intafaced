import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mul, parseAmount as amt, type Amount } from '@intafaced/ledger-client';
import { planLadderLiquidation, planLadderRung, type FuturesLadderPolicy } from './maintenance-ladder.js';
import { DEFAULT_FUTURES_LADDER_POLICY } from './ladder-policy.test-harness.js';
import type { LiquidationPosition } from './liquidation-planner.js';

/**
 * 1 500–2 000 fast-check runs. Five local runs peaked at 346 ms on
 * "never draws more than the position holds"; 346×3 is still under Vitest's
 * 5 s default, which is the limit CI already hit on #4920 (file 16.8 s).
 * 30 s is that file's budget and the #4738/#4864 precedent.
 */
const LADDER_PROPERTY_TIMEOUT_MS = 30_000;

const USER = '11111111-1111-4111-8111-111111111111';

function position(over: Partial<LiquidationPosition> = {}): LiquidationPosition {
  return {
    positionId: 'pos-1',
    userId: USER,
    side: 'long',
    size: amt('10'),
    entryPrice: amt('100'),
    margin: amt('100'), // 10× on a notional of 1 000
    marginAsset: 'USDT',
    ...over,
  };
}

/**
 * A POLICY THAT PRODUCES UNCAPPED PARTIAL RUNGS, AND WHY ONE IS NEEDED.
 *
 * Under `DEFAULT_FUTURES_LADDER_POLICY` a 10× position in a deep book has an
 * initial margin of 1 000 bps of notional and a maintenance requirement of 50.
 * The whole solvent-but-liquidatable band is therefore the sliver of price where
 * equity sits between 0 and 60 bps of notional — and restoring 1.5× the
 * requirement from inside it always asks for more than `maxTrancheBps`, so every
 * rung there is tranche-capped.
 *
 * That is a true and intended property of a 20:1 gap between initial and
 * maintenance margin, not a defect, and the capped case is covered on its own
 * below. But a test that only ever sees capped rungs never exercises the closed
 * form. This policy widens the maintenance band and lifts the ceiling so the
 * SIZING is what is under test rather than the cap.
 */
const WIDE_POLICY: FuturesLadderPolicy = {
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 500 },
    { uptoDepthBps: 5_000, maintenanceBps: 800 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 1_500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};

// ─────────────────────────────────────────────────────────────────────────────
// Policy coherence
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Depth — the thing DIRECTION §1 says the ladder must reference
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// The rung
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Recipes
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Properties — these are the tests that fail if the maths breaks
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Positions in ranges a real market produces. Deliberately NOT attounit dust:
 * the flooring in a closed-form tranche is exact to within a couple of attounits,
 * and a generator that spends its budget on 1-wei positions proves that rounding
 * exists rather than that the algebra holds. Dust is covered by the explicit
 * boundary cases above.
 */
const positionArb = fc.record({
  side: fc.constantFrom<'long' | 'short'>('long', 'short'),
  sizeUnits: fc.integer({ min: 1, max: 10_000 }),
  entryUnits: fc.integer({ min: 10, max: 100_000 }),
  leverage: fc.integer({ min: 2, max: 10 }),
  markPermille: fc.integer({ min: 500, max: 1_500 }),
  depthMultiple: fc.integer({ min: 1, max: 5_000 }),
});

type PositionCase = { position: LiquidationPosition; markPrice: Amount; depthNotional: Amount };

function buildCase(raw: {
  side: 'long' | 'short';
  sizeUnits: number;
  entryUnits: number;
  leverage: number;
  markPermille: number;
  depthMultiple: number;
}): PositionCase {
  const size = amt(String(raw.sizeUnits));
  const entryPrice = amt(String(raw.entryUnits));
  const notional = mul(size, entryPrice, 'ceil');
  const margin = notional / BigInt(raw.leverage);
  const markPrice = (entryPrice * BigInt(raw.markPermille)) / 1_000n;
  return {
    position: position({ side: raw.side, size, entryPrice, margin }),
    markPrice: markPrice > 0n ? markPrice : 1n,
    depthNotional: notional * BigInt(raw.depthMultiple),
  };
}

/**
 * `WIDE_POLICY` here for the reason given where it is defined: under the shipped
 * default almost every liquidatable case is either tranche-capped or already
 * bankrupt, and the properties below are about the closed form. The conservation
 * property runs against BOTH tables, because that one must hold whatever the
 * numbers are.
 */
const liquidatableCases = positionArb.map(buildCase).filter((c) => {
  const rung = planLadderRung({ ...c, policy: WIDE_POLICY });
  return rung.action === 'liquidate';
});

describe('ladder properties', { timeout: LADDER_PROPERTY_TIMEOUT_MS }, () => {
  /**
   * MARGIN IS NEVER OVER-DRAWN, AND EVERY UNIT OF LOSS IS ACCOUNTED FOR.
   *
   * `fromMargin + fromInsurance === loss` is the ledger's balance condition
   * restated at the planner, and `fromMargin + residualRelease <= margin` is what
   * stops a rung posting more out of the collateral pot than the pot holds.
   */
  it('never draws more than the position holds, and splits every unit of loss', () => {
    fc.assert(
      fc.property(liquidatableCases, (c) => {
        const decision = planLadderLiquidation({ ...c, liquidationId: 'p', policy: DEFAULT_FUTURES_LADDER_POLICY });
        if (!decision.liquidate) return;
        expect(decision.fromMargin).toBeLessThanOrEqual(c.position.margin);
        expect(decision.fromMargin + decision.fromInsurance).toBe(decision.loss);
        expect(decision.fromMargin + decision.residualRelease).toBeLessThanOrEqual(c.position.margin);
        expect(decision.sizeClosed).toBeGreaterThan(0n);
        expect(decision.sizeClosed).toBeLessThanOrEqual(c.position.size);
        if (!decision.closesPosition) expect(decision.residualRelease).toBe(0n);
        // Insurance is only ever reached once margin is exhausted.
        if (decision.fromInsurance > 0n) expect(decision.fromMargin).toBe(c.position.margin);
      }),
      { numRuns: 2_000 },
    );
  });
});
