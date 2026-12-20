import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { ProviderFeeLine, ProviderRounding } from '@intafaced/contracts/pay-provider-terms-procedures';
import { contractedFee, divideRounded, fitsDecimals, minorUnit, percentUnits, reserveHeld, type RollingReserve } from './math.js';

const usd = (percent: string, fixed = '0'): ProviderFeeLine => ({ assetCode: 'USD', decimals: 2, percent, fixed });
const fee = (amount: string, line: ProviderFeeLine, rounding: ProviderRounding) =>
  formatAmount(contractedFee(parseAmount(amount), line, rounding));

describe('provider fee', () => {
  it('charges the percentage plus the fixed amount, in the provider’s minor unit', () => {
    expect(fee('100', usd('2.9', '0.3'), 'half_up')).toBe('3.2');
    expect(fee('0', usd('2.9', '0.3'), 'half_up')).toBe('0.3');
    expect(fee('1000', { assetCode: 'JPY', decimals: 0, percent: '3.6', fixed: '0' }, 'down')).toBe('36');
  });

  it('rounds the percentage part by the provider’s rule', () => {
    expect(fee('10.05', usd('2.9'), 'down')).toBe('0.29');
    expect(fee('10.05', usd('2.9'), 'up')).toBe('0.3');
    expect(fee('10.05', usd('2.9'), 'half_up')).toBe('0.29');
    expect(fee('10.05', usd('2.9'), 'half_even')).toBe('0.29');
  });

  it('breaks an exact half up for half_up and to the even unit for half_even', () => {
    expect(fee('0.5', usd('1'), 'half_up')).toBe('0.01');
    expect(fee('0.5', usd('1'), 'half_even')).toBe('0');
    expect(fee('1.5', usd('1'), 'half_even')).toBe('0.02');
    expect(fee('2.5', usd('1'), 'half_up')).toBe('0.03');
    expect(fee('2.5', usd('1'), 'half_even')).toBe('0.02');
  });

  it('keeps 18 decimal places when the provider does', () => {
    const line: ProviderFeeLine = { assetCode: 'USDC', decimals: 18, percent: '0.0001', fixed: '0.000000000000000001' };
    expect(fee('1', line, 'down')).toBe('0.000001000000000001');
  });

  it('refuses a fixed fee finer than the provider’s minor unit and a negative amount', () => {
    expect(() => contractedFee(parseAmount('1'), usd('1', '0.001'), 'down')).toThrow(RangeError);
    expect(() => contractedFee(-1n, usd('1'), 'down')).toThrow(RangeError);
  });
});

describe('provider reserve', () => {
  const gross: RollingReserve = { kind: 'rolling', percent: '10', holdDays: 90, basis: 'gross' };
  const net: RollingReserve = { ...gross, basis: 'net' };

  it('holds a share of the gross or of the amount after the fee', () => {
    const amount = parseAmount('100');
    const charged = parseAmount('3.2');
    expect(formatAmount(reserveHeld({ amount, fee: charged, reserve: gross, decimals: 2, rounding: 'half_up' }))).toBe('10');
    expect(formatAmount(reserveHeld({ amount, fee: charged, reserve: net, decimals: 2, rounding: 'half_up' }))).toBe('9.68');
  });

  it('holds nothing on the net when the fee is larger than the amount', () => {
    expect(reserveHeld({ amount: parseAmount('0.1'), fee: parseAmount('0.3'), reserve: net, decimals: 2, rounding: 'up' })).toBe(0n);
  });

  it('holds everything at 100%', () => {
    expect(
      formatAmount(
        reserveHeld({ amount: parseAmount('12.34'), fee: 0n, reserve: { ...gross, percent: '100' }, decimals: 2, rounding: 'up' }),
      ),
    ).toBe('12.34');
  });
});

describe('the arithmetic underneath', () => {
  it('reads percentages exactly and refuses anything else', () => {
    expect(percentUnits('0')).toBe(0n);
    expect(percentUnits('2.9')).toBe(29_000n);
    expect(percentUnits('99.9999')).toBe(999_999n);
    expect(percentUnits('100')).toBe(1_000_000n);
    expect(() => percentUnits('100.0001')).toThrow(RangeError);
    expect(() => percentUnits('1.23456')).toThrow(RangeError);
    expect(() => percentUnits('-1')).toThrow(RangeError);
    expect(() => percentUnits('')).toThrow(RangeError);
  });

  it('refuses a negative numerator, a zero denominator and decimals out of range', () => {
    expect(() => divideRounded(-1n, 2n, 'down')).toThrow(RangeError);
    expect(() => divideRounded(1n, 0n, 'down')).toThrow(RangeError);
    expect(() => minorUnit(19)).toThrow(RangeError);
    expect(() => minorUnit(-1)).toThrow(RangeError);
    expect(() => minorUnit(1.5)).toThrow(RangeError);
  });

  it('knows which amounts fit a minor unit', () => {
    expect(fitsDecimals(parseAmount('1.23'), 2)).toBe(true);
    expect(fitsDecimals(parseAmount('1.234'), 2)).toBe(false);
    expect(fitsDecimals(parseAmount('5'), 0)).toBe(true);
    expect(fitsDecimals(1n, 18)).toBe(true);
  });
});
