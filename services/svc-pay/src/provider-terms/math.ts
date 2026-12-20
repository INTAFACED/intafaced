import { DECIMALS, MoneyError, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { ProviderFeeLine, ProviderReserveTerms, ProviderRounding } from '@intafaced/contracts/pay-provider-terms-procedures';

const PERCENT_SCALE = 10_000n;
const WHOLE = 100n * PERCENT_SCALE;
const BELOW_PERCENT_UNIT = 10n ** BigInt(DECIMALS - 4);

export type RollingReserve = Extract<ProviderReserveTerms, { kind: 'rolling' }>;

export function percentUnits(percent: string): bigint {
  let scaled: Amount;
  try {
    scaled = parseAmount(percent);
  } catch (err) {
    if (err instanceof MoneyError) throw new RangeError(`not a percentage: ${percent}`);
    throw err;
  }
  if (scaled < 0n || scaled % BELOW_PERCENT_UNIT !== 0n) throw new RangeError(`not a percentage with at most 4 decimal places: ${percent}`);
  const units = scaled / BELOW_PERCENT_UNIT;
  if (units > WHOLE) throw new RangeError(`a percentage above 100: ${percent}`);
  return units;
}

export function divideRounded(numerator: bigint, denominator: bigint, rounding: ProviderRounding): bigint {
  if (numerator < 0n || denominator <= 0n) throw new RangeError('divideRounded takes a non-negative numerator and a positive denominator');
  const q = numerator / denominator;
  const r = numerator % denominator;
  if (r === 0n) return q;
  switch (rounding) {
    case 'down':
      return q;
    case 'up':
      return q + 1n;
    case 'half_up':
      return 2n * r >= denominator ? q + 1n : q;
    case 'half_even': {
      const twice = 2n * r;
      if (twice !== denominator) return twice > denominator ? q + 1n : q;
      return q % 2n === 0n ? q : q + 1n;
    }
  }
}

export function minorUnit(decimals: number): Amount {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > DECIMALS) throw new RangeError(`decimals out of range: ${decimals}`);
  return 10n ** BigInt(DECIMALS - decimals);
}

export function fitsDecimals(amount: Amount, decimals: number): boolean {
  return amount % minorUnit(decimals) === 0n;
}

export interface ShareRule {
  readonly percent: string;
  readonly decimals: number;
  readonly rounding: ProviderRounding;
}

export function shareOf(basis: Amount, rule: ShareRule): Amount {
  const unit = minorUnit(rule.decimals);
  return divideRounded(basis * percentUnits(rule.percent), WHOLE * unit, rule.rounding) * unit;
}

export function contractedFee(amount: Amount, line: ProviderFeeLine, rounding: ProviderRounding): Amount {
  if (amount < 0n) throw new RangeError('a fee is charged on a non-negative amount');
  const fixed = parseAmount(line.fixed);
  if (!fitsDecimals(fixed, line.decimals))
    throw new RangeError(`the fixed fee ${line.fixed} has more than ${line.decimals} decimal places`);
  return shareOf(amount, { percent: line.percent, decimals: line.decimals, rounding }) + fixed;
}

export interface ReserveCase {
  readonly amount: Amount;
  readonly fee: Amount;
  readonly reserve: RollingReserve;
  readonly decimals: number;
  readonly rounding: ProviderRounding;
}

export function reserveBasis(amount: Amount, fee: Amount, reserve: RollingReserve): Amount {
  if (reserve.basis === 'gross') return amount;
  return amount > fee ? amount - fee : 0n;
}

export function reserveHeld(c: ReserveCase): Amount {
  return shareOf(reserveBasis(c.amount, c.fee, c.reserve), { percent: c.reserve.percent, decimals: c.decimals, rounding: c.rounding });
}
