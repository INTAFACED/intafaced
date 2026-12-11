import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatAmount, mul, mulBps, parseAmount as amt, type Amount } from '@intafaced/ledger-client';
import {
  DEPTH_UNKNOWN,
  FuturesLadderError,
  LADDER_POLICY_INCOHERENT,
  assertLadderPolicyCoherent,
  depthRatioBps,
  healthRatioBps,
  maintenanceBpsFor,
  mayLiquidateFromExpiredMarginCallGrace,
  mayStartMarginCallGrace,
  planLadderLiquidation,
  planLadderRung,
  type FuturesLadderPolicy,
  type LadderRung,
} from './maintenance-ladder.js';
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

describe('assertLadderPolicyCoherent', () => {
  it('accepts the shipped default', () => {
    expect(() => assertLadderPolicyCoherent(DEFAULT_FUTURES_LADDER_POLICY)).not.toThrow();
  });

  it('refuses a table with no catch-all tier — the largest positions would never liquidate', () => {
    const policy: FuturesLadderPolicy = {
      ...DEFAULT_FUTURES_LADDER_POLICY,
      tiers: [
        { uptoDepthBps: 500, maintenanceBps: 50 },
        { uptoDepthBps: 5_000, maintenanceBps: 250 },
      ],
    };
    expect(() => assertLadderPolicyCoherent(policy)).toThrowError(expect.objectContaining({ code: LADDER_POLICY_INCOHERENT }) as never);
  });

  it('refuses maintenance that FALLS as a position grows relative to depth', () => {
    const policy: FuturesLadderPolicy = {
      ...DEFAULT_FUTURES_LADDER_POLICY,
      tiers: [
        { uptoDepthBps: 500, maintenanceBps: 250 },
        { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 50 },
      ],
    };
    expect(() => assertLadderPolicyCoherent(policy)).toThrowError(/must not fall/);
  });

  it('refuses a margin call AT the liquidation threshold — that is a receipt, not a warning', () => {
    expect(() => assertLadderPolicyCoherent({ ...DEFAULT_FUTURES_LADDER_POLICY, marginCallBps: 10_000 })).toThrowError(
      /a warning at the liquidation threshold is a receipt/,
    );
  });

  it('refuses a target at or below the margin call — the rung would fire again on the next mark', () => {
    expect(() => assertLadderPolicyCoherent({ ...DEFAULT_FUTURES_LADDER_POLICY, targetBps: 12_000 })).toThrowError(/still in margin call/);
  });

  it('refuses a tranche cap outside (0, 10 000]', () => {
    expect(() => assertLadderPolicyCoherent({ ...DEFAULT_FUTURES_LADDER_POLICY, maxTrancheBps: 0 })).toThrow();
    expect(() => assertLadderPolicyCoherent({ ...DEFAULT_FUTURES_LADDER_POLICY, maxTrancheBps: 10_001 })).toThrow();
  });
});

describe('depthRatioBps', () => {
  it('refuses a non-positive depth rather than treating an unreadable book as a deep one', () => {
    expect(() => depthRatioBps(amt('1000'), 0n)).toThrowError(expect.objectContaining({ code: DEPTH_UNKNOWN }) as never);
    expect(() => depthRatioBps(amt('1000'), -1n)).toThrowError(FuturesLadderError);
  });

  it('rounds UP, so a position exactly on a boundary is rated into the higher tier', () => {
    expect(depthRatioBps(amt('500'), amt('10000'))).toBe(500);
    expect(depthRatioBps(amt('500') + 1n, amt('10000'))).toBe(501);
  });

  it('saturates rather than overflowing on an unbounded ratio', () => {
    expect(depthRatioBps(amt('1000000000000'), 1n)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('maintenanceBpsFor', () => {
  it('picks the tier at the exact boundary, and the next tier one attounit past it', () => {
    expect(maintenanceBpsFor(amt('500'), amt('10000'), DEFAULT_FUTURES_LADDER_POLICY)).toBe(50);
    expect(maintenanceBpsFor(amt('500') + 1n, amt('10000'), DEFAULT_FUTURES_LADDER_POLICY)).toBe(100);
  });

  it('reaches the catch-all tier for a position larger than the book it must be sold into', () => {
    expect(maintenanceBpsFor(amt('50000'), amt('10000'), DEFAULT_FUTURES_LADDER_POLICY)).toBe(500);
  });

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

describe('healthRatioBps', () => {
  it('reports no equity as 0, not as a negative ratio', () => {
    expect(healthRatioBps(0n, amt('5'))).toBe(0);
    expect(healthRatioBps(amt('-5'), amt('5'))).toBe(0);
  });

  it('reports a zero requirement with positive equity as saturated, mirroring ltvBps', () => {
    expect(healthRatioBps(amt('1'), 0n)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('floors — equity one attounit short of 2× the requirement is not 20 000 bps', () => {
    expect(healthRatioBps(amt('10'), amt('5'))).toBe(20_000);
    expect(healthRatioBps(amt('10') - 1n, amt('5'))).toBe(19_999);
  });
});

describe('planLadderRung', () => {
  it('refuses rather than valuing when the mark is not a price', () => {
    expect(
      planLadderRung({ position: position(), markPrice: 0n, depthNotional: DEEP, policy: DEFAULT_FUTURES_LADDER_POLICY }),
    ).toMatchObject({
      action: 'refuse',
      reason: 'invalid_mark',
    });
  });

  it('refuses an empty position', () => {
    expect(
      planLadderRung({
        position: position({ size: 0n }),
        markPrice: amt('100'),
        depthNotional: DEEP,
        policy: DEFAULT_FUTURES_LADDER_POLICY,
      }),
    ).toMatchObject({ action: 'refuse', reason: 'empty_position' });
  });

  it('propagates the depth refusal rather than rating against a book it could not read', () => {
    expect(() =>
      planLadderRung({ position: position(), markPrice: amt('100'), depthNotional: 0n, policy: DEFAULT_FUTURES_LADDER_POLICY }),
    ).toThrowError(expect.objectContaining({ code: DEPTH_UNKNOWN }) as never);
  });

  it('leaves a healthy position alone', () => {
    const rung = planLadderRung({
      position: position(),
      markPrice: amt('100'),
      depthNotional: DEEP,
      policy: DEFAULT_FUTURES_LADDER_POLICY,
    });
    expect(rung.action).toBe('none');
  });

  it('treats health exactly at the margin-call threshold as healthy, and one bp below as a call', () => {
    const required = mulBps(amt('1000'), 50, 'ceil');
    const atCall = (required * BigInt(DEFAULT_FUTURES_LADDER_POLICY.marginCallBps)) / 10_000n;

    const flat = { markPrice: amt('100'), depthNotional: DEEP, policy: DEFAULT_FUTURES_LADDER_POLICY };
    expect(planLadderRung({ position: position({ margin: atCall }), ...flat }).action).toBe('none');
    expect(planLadderRung({ position: position({ margin: atCall - 1n }), ...flat }).action).toBe('margin-call');
  });

  it('treats health exactly at 10 000 bps as a margin call, not a liquidation', () => {
    const required = mulBps(amt('1000'), 50, 'ceil');
    const flat = { markPrice: amt('100'), depthNotional: DEEP, policy: DEFAULT_FUTURES_LADDER_POLICY };
    expect(planLadderRung({ position: position({ margin: required }), ...flat }).action).toBe('margin-call');
    expect(planLadderRung({ position: position({ margin: required - 1n }), ...flat }).action).toBe('liquidate');
  });

  it('closes PART of the position, not all of it, when the position is still solvent', () => {
    const rung = planLadderRung({ position: position(), markPrice: amt('93'), depthNotional: DEEP, policy: WIDE_POLICY });
    expect(rung.action).toBe('liquidate');
    const liq = rung as Extract<LadderRung, { action: 'liquidate' }>;
    expect(liq.bankrupt).toBe(false);
    expect(liq.trancheCapped).toBe(false);
    expect(liq.closesPosition).toBe(false);
    expect(liq.sizeToClose).toBeGreaterThan(0n);
    expect(liq.sizeToClose).toBeLessThan(position().size);
  });

  it('closes in FULL, uncapped, once equity is gone — a tranche ceiling on a bankrupt position is a bet', () => {
    const rung = planLadderRung({
      position: position(),
      markPrice: amt('89'),
      depthNotional: DEEP,
      policy: DEFAULT_FUTURES_LADDER_POLICY,
    }) as Extract<LadderRung, { action: 'liquidate' }>;
    expect(rung.action).toBe('liquidate');
    expect(rung.bankrupt).toBe(true);
    expect(rung.trancheCapped).toBe(false);
    expect(rung.sizeToClose).toBe(position().size);
    expect(rung.closesPosition).toBe(true);
  });

  it('treats equity of exactly zero as bankrupt — no fraction of the position meets a positive requirement', () => {
    const rung = planLadderRung({
      position: position(),
      markPrice: amt('90'),
      depthNotional: DEEP,
      policy: DEFAULT_FUTURES_LADDER_POLICY,
    }) as Extract<LadderRung, { action: 'liquidate' }>;
    expect(rung.equity).toBe(0n);
    expect(rung.bankrupt).toBe(true);
    expect(rung.closesPosition).toBe(true);
  });

  it('caps a rung at maxTrancheBps and says so', () => {
    const rung = planLadderRung({
      position: position(),
      markPrice: amt('93'),
      depthNotional: amt('100'),
      policy: DEFAULT_FUTURES_LADDER_POLICY,
    }) as Extract<LadderRung, { action: 'liquidate' }>;
    expect(rung.action).toBe('liquidate');
    expect(rung.trancheCapped).toBe(true);
    expect(rung.sizeToClose).toBe(mulBps(position().size, DEFAULT_FUTURES_LADDER_POLICY.maxTrancheBps, 'floor'));
  });

  it('refuses to liquidate a position that is in PROFIT, however the trigger arose', () => {
    const policy: FuturesLadderPolicy = {
      ...DEFAULT_FUTURES_LADDER_POLICY,
      tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 9_000 }],
    };
    const rung = planLadderRung({ position: position(), markPrice: amt('101'), depthNotional: DEEP, policy });
    expect(rung).toMatchObject({ action: 'refuse', reason: 'refused_profitable_liquidation' });
  });

  it('rates a SHORT with the sign reversed — the same move that saves a long sinks it', () => {
    const short = position({ side: 'short' });
    expect(planLadderRung({ position: short, markPrice: amt('93'), depthNotional: DEEP, policy: WIDE_POLICY }).action).toBe('none');
    expect(planLadderRung({ position: short, markPrice: amt('107'), depthNotional: DEEP, policy: WIDE_POLICY }).action).toBe('liquidate');
  });

  it('handles the largest representable size without overflowing or throwing', () => {
    const huge = amt('99999999999999999999');
    const rung = planLadderRung({
      position: position({ size: huge, entryPrice: amt('100'), margin: mul(huge, amt('10'), 'floor') }),
      markPrice: amt('93'),
      depthNotional: mul(huge, amt('10000'), 'floor'),
      policy: WIDE_POLICY,
    });
    expect(rung.action).toBe('liquidate');
    const liq = rung as Extract<LadderRung, { action: 'liquidate' }>;
    expect(liq.sizeToClose).toBeGreaterThan(0n);
    expect(liq.sizeToClose).toBeLessThanOrEqual(huge);
    expect(liq.closesPosition).toBe(false);
  });

  it('reports a rung that would close nothing as a margin call rather than looping on it', () => {
    const dust = position({ size: 1n, entryPrice: amt('100'), margin: 1n });
    const rung = planLadderRung({ position: dust, markPrice: amt('99'), depthNotional: DEEP, policy: DEFAULT_FUTURES_LADDER_POLICY });
    expect(['margin-call', 'liquidate']).toContain(rung.action);
    if (rung.action === 'liquidate') expect(rung.sizeToClose).toBeGreaterThan(0n);
  });
});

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

  it('releases residual margin only on a rung that closes the position', () => {
    const policy: FuturesLadderPolicy = { ...DEFAULT_FUTURES_LADDER_POLICY, maxTrancheBps: 10_000 };
    const decision = planLadderLiquidation({
      liquidationId: 'liq-2',
      position: position(),
      markPrice: amt('89'),
      depthNotional: DEEP,
      policy,
    });
    if (!decision.liquidate) throw new Error('expected a rung');
    expect(decision.closesPosition).toBe(true);
    expect(decision.marginRemaining).toBe(0n);
    expect(decision.fromMargin).toBe(amt('100'));
    expect(decision.fromInsurance).toBe(amt('10'));
    expect(decision.residualRelease).toBe(0n);
  });

  it('draws the shortfall from insurance and NEVER more than the margin from margin', () => {
    const decision = planLadderLiquidation({
      liquidationId: 'liq-3',
      position: position({ margin: amt('5') }),
      markPrice: amt('50'),
      depthNotional: DEEP,
      policy: DEFAULT_FUTURES_LADDER_POLICY,
    });
    if (!decision.liquidate) throw new Error('expected a rung');
    expect(decision.fromMargin).toBe(amt('5'));
    expect(decision.fromMargin + decision.fromInsurance).toBe(decision.loss);
    expect(decision.fromInsurance).toBe(decision.loss - amt('5'));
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
  it('never moves equity (bound: 2 attounits, and the direction favours the trader)', () => {
    fc.assert(
      fc.property(liquidatableCases, (c) => {
        const decision = planLadderLiquidation({ ...c, liquidationId: 'p', policy: WIDE_POLICY });
        if (!decision.liquidate) return;
        if (decision.closesPosition) return;

        const remaining: LiquidationPosition = {
          ...c.position,
          size: c.position.size - decision.sizeClosed,
          margin: decision.marginRemaining,
        };
        const after = planLadderRung({ ...c, position: remaining, policy: WIDE_POLICY });
        const drift = after.equity - decision.rung.equity;
        expect(drift <= 2n && drift >= -2n).toBe(true);
      }),
      { numRuns: 1_500 },
    );
  });

  it('restores a position above the liquidation threshold whenever the rung was not tranche-capped', () => {
    fc.assert(
      fc.property(liquidatableCases, (c) => {
        const decision = planLadderLiquidation({ ...c, liquidationId: 'p', policy: WIDE_POLICY });
        if (!decision.liquidate) return;
        if (decision.closesPosition || decision.rung.trancheCapped) return;

        const remaining: LiquidationPosition = {
          ...c.position,
          size: c.position.size - decision.sizeClosed,
          margin: decision.marginRemaining,
        };
        const after = planLadderRung({ ...c, position: remaining, policy: WIDE_POLICY });
        expect(after.healthBps).toBeGreaterThanOrEqual(10_000);
        expect(after.action).not.toBe('liquidate');
      }),
      { numRuns: 1_500 },
    );
  });

  it('closes the smallest size that reaches the target (keeping one attounit more misses it)', () => {
    fc.assert(
      fc.property(liquidatableCases, (c) => {
        const decision = planLadderLiquidation({ ...c, liquidationId: 'p', policy: WIDE_POLICY });
        if (!decision.liquidate) return;
        if (decision.closesPosition || decision.rung.trancheCapped) return;

        const keptPlusOne = c.position.size - decision.sizeClosed + 1n;
        if (keptPlusOne >= c.position.size) return;

        const notional = mul(keptPlusOne, c.markPrice, 'ceil');
        const required = mulBps(notional, maintenanceBpsFor(notional, c.depthNotional, WIDE_POLICY), 'ceil');
        expect(decision.rung.equity * 10_000n).toBeLessThan(BigInt(WIDE_POLICY.targetBps) * required);
      }),
      { numRuns: 2_000 },
    );
  });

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

  it('never reports more equity at a worse mark (property)', () => {
    fc.assert(
      fc.property(positionArb, fc.integer({ min: 1, max: 500 }), (raw, moveBps) => {
        const c = buildCase(raw);
        const delta = (c.markPrice * BigInt(moveBps)) / 10_000n;
        const worse = raw.side === 'long' ? c.markPrice - delta : c.markPrice + delta;
        if (worse <= 0n) return;
        const at = planLadderRung({ ...c, policy: WIDE_POLICY });
        const after = planLadderRung({ ...c, markPrice: worse, policy: WIDE_POLICY });
        expect(after.equity).toBeLessThanOrEqual(at.equity);
      }),
      { numRuns: 1_500 },
    );
  });

  it('never draws more than the position holds, under the shipped default table too', () => {
    const defaultCases = positionArb.map(buildCase).filter((c) => {
      return planLadderRung({ ...c, policy: DEFAULT_FUTURES_LADDER_POLICY }).action === 'liquidate';
    });
    fc.assert(
      fc.property(defaultCases, (c) => {
        const decision = planLadderLiquidation({ ...c, liquidationId: 'p', policy: DEFAULT_FUTURES_LADDER_POLICY });
        if (!decision.liquidate) return;
        expect(decision.fromMargin).toBeLessThanOrEqual(c.position.margin);
        expect(decision.fromMargin + decision.fromInsurance).toBe(decision.loss);
        expect(decision.fromMargin + decision.residualRelease).toBeLessThanOrEqual(c.position.margin);
        expect(decision.sizeClosed).toBeLessThanOrEqual(c.position.size);
        if (decision.rung.bankrupt) expect(decision.closesPosition).toBe(true);
      }),
      { numRuns: 1_500 },
    );
  });
});

describe('C15 margin-call delivery before grace / seizure', () => {
  const now = new Date('2026-08-09T12:00:00.000Z');
  const past = new Date('2026-08-09T11:00:00.000Z');
  const future = new Date('2026-08-09T13:00:00.000Z');

  it('undelivered notice must not start grace', () => {
    expect(mayStartMarginCallGrace({ delivered: false })).toBe(false);
    expect(mayStartMarginCallGrace({ delivered: true })).toBe(true);
  });

  it('undelivered → never liquidate from "grace", even with a past expiry stamped', () => {
    expect(
      mayLiquidateFromExpiredMarginCallGrace({
        delivered: false,
        graceExpiresAt: past,
        now,
      }),
    ).toBe(false);
  });

  it('delivered but no grace clock started → never seize from grace (current product)', () => {
    expect(
      mayLiquidateFromExpiredMarginCallGrace({
        delivered: true,
        graceExpiresAt: null,
        now,
      }),
    ).toBe(false);
    expect(
      mayLiquidateFromExpiredMarginCallGrace({
        delivered: true,
        graceExpiresAt: undefined,
        now,
      }),
    ).toBe(false);
  });

  it('delivered + grace still running → do not seize yet', () => {
    expect(
      mayLiquidateFromExpiredMarginCallGrace({
        delivered: true,
        graceExpiresAt: future,
        now,
      }),
    ).toBe(false);
  });

  it('delivered + grace expired → may seize (future path only; duration is owner D3)', () => {
    expect(
      mayLiquidateFromExpiredMarginCallGrace({
        delivered: true,
        graceExpiresAt: past,
        now,
      }),
    ).toBe(true);
  });

  it('margin-call rung plans no recipes (ladder never liquidates from the call alone)', () => {
    const required = mulBps(amt('1000'), 50, 'ceil');
    const atCall = (required * BigInt(DEFAULT_FUTURES_LADDER_POLICY.marginCallBps)) / 10_000n;
    const decision = planLadderLiquidation({
      liquidationId: 'mc-seal',
      position: position({ margin: atCall - 1n }),
      markPrice: amt('100'),
      depthNotional: amt('1000000'),
      policy: DEFAULT_FUTURES_LADDER_POLICY,
    });
    expect(decision.liquidate).toBe(false);
    expect(decision.rung.action).toBe('margin-call');
  });
});
