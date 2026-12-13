import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mul, parseAmount as amt, type Amount } from '@intafaced/ledger-client';
import { maintenanceBpsFor, planLadderLiquidation, planLadderRung, type FuturesLadderPolicy } from './maintenance-ladder.js';
import { DEFAULT_FUTURES_LADDER_POLICY } from './ladder-policy.test-harness.js';
import type { LiquidationPosition } from './liquidation-planner.js';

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

describe('maintenanceBpsFor', () => {
  it('never requires LESS margin from a thinner book (property)', { timeout: LADDER_PROPERTY_TIMEOUT_MS }, () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 30n }),
        fc.bigInt({ min: 1n, max: 10n ** 30n }),
        fc.bigInt({ min: 1n, max: 10n ** 30n }),
        (notional, d1, d2) => {
          const thin = d1 < d2 ? d1 : d2;
          const deep = d1 < d2 ? d2 : d1;
          const mmThin = maintenanceBpsFor(notional, thin, DEFAULT_FUTURES_LADDER_POLICY);
          const mmDeep = maintenanceBpsFor(notional, deep, DEFAULT_FUTURES_LADDER_POLICY);
          expect(mmThin).toBeGreaterThanOrEqual(mmDeep);
        },
      ),
      { numRuns: 2_000 },
    );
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
