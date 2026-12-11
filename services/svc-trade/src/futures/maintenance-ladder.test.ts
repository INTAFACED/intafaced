import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatAmount, mul, parseAmount as amt, type Amount } from '@intafaced/ledger-client';
import { planLadderLiquidation, planLadderRung, type FuturesLadderPolicy } from './maintenance-ladder.js';
import { DEFAULT_FUTURES_LADDER_POLICY } from './ladder-policy.test-harness.js';
import type { LiquidationPosition } from './liquidation-planner.js';
import { callKey } from './close-calls.js';

const LADDER_PROPERTY_TIMEOUT_MS = 30_000;

const USER = '11111111-1111-4111-8111-111111111111';

function position(over: Partial<LiquidationPosition> = {}): LiquidationPosition {
  return {
    positionId: 'pos-1',
    userId: USER,
    side: 'long',
    size: amt('10'),
    entryPrice: amt('100'),
    margin: amt('100'),
    marginAsset: 'USDT',
    ...over,
  };
}

const DEEP = amt('1000000');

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






describe('planLadderLiquidation', () => {
  it('posts a realised loss and NO margin release on a partial rung', () => {
    const decision = planLadderLiquidation({
      liquidationId: 'liq-1',
      position: position(),
      markPrice: amt('93'),
      depthNotional: DEEP,
      policy: WIDE_POLICY,
    });
    expect(decision.liquidate).toBe(true);
    if (!decision.liquidate) return;
    expect(decision.reason).toBe('ladder_partial');
    expect(decision.residualRelease).toBe(0n);
    expect(decision.marginRemaining).toBe(position().margin - decision.fromMargin);
    expect(decision.calls.map((c) => c.recipe)).toEqual(['futuresRealizeLoss']);
  });



  it('keys the loss off the attempt id so a replayed rung dedupes in the ledger', () => {
    const decision = planLadderLiquidation({
      liquidationId: 'liq:pos-1:2026-08-08T00:00',
      position: position(),
      markPrice: amt('93'),
      depthNotional: DEEP,
      policy: WIDE_POLICY,
    });
    if (!decision.liquidate) throw new Error('expected a rung');
    if (decision.closesPosition) {
      expect(callKey(decision.calls[0]!)).toBe('futures.loss:liq:pos-1:2026-08-08T00:00:loss');
    } else {
      expect(callKey(decision.calls[0]!)).toBe(
        `futures.loss:liq:pos-1:2026-08-08T00:00:loss:partial:${formatAmount(decision.sizeClosed)}:${formatAmount(position().size)}`,
      );
    }
    const replay = planLadderLiquidation({
      liquidationId: 'liq:pos-1:2026-08-08T00:00',
      position: position(),
      markPrice: amt('93'),
      depthNotional: DEEP,
      policy: WIDE_POLICY,
    });
    if (!replay.liquidate) throw new Error('expected replay rung');
    expect(callKey(replay.calls[0]!)).toBe(callKey(decision.calls[0]!));
  });
});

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

const liquidatableCases = positionArb.map(buildCase).filter((c) => {
  const rung = planLadderRung({ ...c, policy: WIDE_POLICY });
  return rung.action === 'liquidate';
});

describe('ladder properties', { timeout: LADDER_PROPERTY_TIMEOUT_MS }, () => {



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
        if (decision.fromInsurance > 0n) expect(decision.fromMargin).toBe(c.position.margin);
      }),
      { numRuns: 2_000 },
    );
  });


});

