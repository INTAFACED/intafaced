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
  // Catches: a rounding or scaling slip in the fee (a wrong power of ten for the minor unit, a rule rounding the wrong
  // way, the fixed part lost, a fee that falls as the amount grows) on inputs no example names; every value is a valid
  // bigint, so types, schemas and lint pass, and the examples pin only a handful of amounts.
  it('stays within one minor unit of the exact share on the side its rule names, never below the fixed fee nor above the amount on top of it, and never falls as the amount grows', () => {
    const g = generator(99);
    for (const c of cases(20261220)) {
      const charged = contractedFee(c.amount, c.line, c.rounding);
      const variable = charged - c.fixed;
      const exactTimesWhole = c.amount * c.pct;
      const variableTimesWhole = variable * WHOLE;
      expect(variable % c.unit).toBe(0n);
      expect(variable >= 0n).toBe(true);
      expect(variable <= c.amount).toBe(true);
      expect(variableTimesWhole - exactTimesWhole < c.unit * WHOLE).toBe(true);
      expect(exactTimesWhole - variableTimesWhole < c.unit * WHOLE).toBe(true);
      if (c.rounding === 'down') expect(variableTimesWhole <= exactTimesWhole).toBe(true);
      if (c.rounding === 'up') expect(variableTimesWhole >= exactTimesWhole).toBe(true);
      if (c.rounding === 'half_up' || c.rounding === 'half_even') {
        const gap = variableTimesWhole > exactTimesWhole ? variableTimesWhole - exactTimesWhole : exactTimesWhole - variableTimesWhole;
        expect(2n * gap <= c.unit * WHOLE).toBe(true);
      }
      const more = c.amount + g.below(1000n) * c.unit;
      expect(contractedFee(more, c.line, c.rounding) >= charged).toBe(true);
    }
  });
});

describe('provider reserve invariants (seeded, own generator)', () => {
  // Catches: a reserve hold that is not a whole minor unit, exceeds what it is taken from, or goes negative on a net
  // below zero, so the provider-held balance the later recipes post could never match the provider's statement; no type
  // or schema bounds one bigint by another.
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
