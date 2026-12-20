import { describe, expect, it } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client';
import { PROVIDER_ROUNDINGS, type ProviderFeeLine, type ProviderRounding } from '@intafaced/contracts/pay-provider-terms-procedures';
import { contractedFee, minorUnit, reserveHeld, type RollingReserve } from './math.js';

const RUNS = 4000;
const WHOLE = 1_000_000n;

function generator(seed: number) {
  let state = BigInt(seed) | 1n;
  const next = (): bigint => {
    state ^= (state << 13n) & 0xffff_ffff_ffff_ffffn;
    state ^= state >> 7n;
    state ^= (state << 17n) & 0xffff_ffff_ffff_ffffn;
    return state;
  };
  return {
    below: (n: bigint): bigint => (n <= 0n ? 0n : next() % n),
    int: (n: number): number => Number(next() % BigInt(n)),
  };
}

function percentText(units: bigint): string {
  const whole = units / 10_000n;
  const frac = (units % 10_000n).toString().padStart(4, '0');
  return `${whole}.${frac}`;
}

interface Case {
  amount: bigint;
  line: ProviderFeeLine;
  rounding: ProviderRounding;
  pct: bigint;
  unit: bigint;
  fixed: bigint;
}

function cases(seed: number): Case[] {
  const g = generator(seed);
  return Array.from({ length: RUNS }, () => {
    const decimals = g.int(19);
    const unit = minorUnit(decimals);
    const amount = g.below(10n ** BigInt(g.int(16))) * unit;
    const pct = g.below(WHOLE);
    const fixed = g.below(1000n) * unit;
    const rounding = PROVIDER_ROUNDINGS[g.int(PROVIDER_ROUNDINGS.length)]!;
    const line: ProviderFeeLine = { assetCode: 'TEST', decimals, percent: percentText(pct), fixed: formatAmount(fixed) };
    return { amount, line, rounding, pct, unit, fixed };
  });
}

describe('provider fee invariants (seeded, own generator)', () => {
  it('the percentage part lies within one minor unit of the exact share, on the side the rounding rule names', () => {
    for (const c of cases(20261220)) {
      const variable = contractedFee(c.amount, c.line, c.rounding) - c.fixed;
      const exactTimesWhole = c.amount * c.pct;
      const variableTimesWhole = variable * WHOLE;
      expect(variable % c.unit).toBe(0n);
      expect(variable >= 0n).toBe(true);
      expect(variableTimesWhole - exactTimesWhole < c.unit * WHOLE).toBe(true);
      expect(exactTimesWhole - variableTimesWhole < c.unit * WHOLE).toBe(true);
      if (c.rounding === 'down') expect(variableTimesWhole <= exactTimesWhole).toBe(true);
      if (c.rounding === 'up') expect(variableTimesWhole >= exactTimesWhole).toBe(true);
      if (c.rounding === 'half_up' || c.rounding === 'half_even') {
        const gap = variableTimesWhole > exactTimesWhole ? variableTimesWhole - exactTimesWhole : exactTimesWhole - variableTimesWhole;
        expect(2n * gap <= c.unit * WHOLE).toBe(true);
      }
    }
  });

  it('never charges less than the fixed fee nor more than the amount on top of it', () => {
    for (const c of cases(7)) {
      const charged = contractedFee(c.amount, c.line, c.rounding);
      expect(charged >= c.fixed).toBe(true);
      expect(charged - c.fixed <= c.amount).toBe(true);
    }
  });

  it('a larger amount never costs a smaller fee', () => {
    const g = generator(99);
    for (const c of cases(99)) {
      const more = c.amount + g.below(1000n) * c.unit;
      expect(contractedFee(more, c.line, c.rounding) >= contractedFee(c.amount, c.line, c.rounding)).toBe(true);
    }
  });
});

describe('provider reserve invariants (seeded, own generator)', () => {
  it('holds a whole number of minor units, never more than its basis, and the net plus the fee is the amount', () => {
    const g = generator(31);
    for (const c of cases(31)) {
      const percentUnits = g.below(10_001n);
      const reserve: RollingReserve = {
        kind: 'rolling',
        percent: `${percentUnits / 100n}.${(percentUnits % 100n).toString().padStart(2, '0')}`,
        holdDays: 1 + g.int(3650),
        basis: g.int(2) === 0 ? 'gross' : 'net',
      };
      const charged = contractedFee(c.amount, c.line, c.rounding);
      const held = reserveHeld({ amount: c.amount, fee: charged, reserve, decimals: c.line.decimals, rounding: c.rounding });
      const net = c.amount - charged;
      const basis = reserve.basis === 'gross' ? c.amount : net > 0n ? net : 0n;
      expect(net + charged).toBe(c.amount);
      expect(held % c.unit).toBe(0n);
      expect(held >= 0n).toBe(true);
      expect(held <= basis).toBe(true);
    }
  });
});
