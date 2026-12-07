import { describe, expect, it } from 'vitest';
import { fmtAmount, fmtPct, fmtPctPoints, fmtPrice, fmtUsd, fmtUsdChange, UNKNOWN } from './format';

describe('fmtUsd', () => {
  it('rounds half up on the exact digits, not on a float', () => {
    expect(fmtUsd('0.285')).toBe('$0.285');
    expect(fmtUsd('1.005')).toBe('$1.01');
    expect(fmtUsd('2.675')).toBe('$2.68');
    expect(fmtUsd('99999999999999999.995')).toBe('$100,000,000,000,000,000.00');
  });
  it('never shows a non-zero value as zero', () => {
    expect(fmtUsd('0.00001')).toBe('<$0.0001');
    expect(fmtUsd('0.0001')).toBe('$0.0001');
  });
  it('returns the dash for unknown input, never 0', () => {
    expect(fmtUsd(null)).toBe(UNKNOWN);
    expect(fmtUsd(undefined)).toBe(UNKNOWN);
    expect(fmtUsd('')).toBe(UNKNOWN);
    expect(fmtUsd('abc')).toBe(UNKNOWN);
    expect(fmtUsdChange(null)).toBe(UNKNOWN);
  });
});

describe('fmtPrice', () => {
  it('never shows a non-zero price as zero', () => {
    expect(fmtPrice('0.000000001', '0.01')).toBe('0.000000001');
  });
  it('dash for unknown', () => {
    expect(fmtPrice(null, '0.01')).toBe(UNKNOWN);
    expect(fmtPrice('x', '0.01')).toBe(UNKNOWN);
  });
});

describe('fmtAmount', () => {
  it('rounds to the asset precision, half up or down', () => {
    expect(fmtAmount('0.123456789', { places: 8 })).toBe('0.12345679');
    expect(fmtAmount('0.123456789', { places: 8, round: 'down' })).toBe('0.12345678');
  });
  it('never rounds a non-zero amount to zero', () => {
    expect(fmtAmount('0.000000001', { places: 8 })).toBe('0.000000001');
    expect(fmtAmount('0.000000001', { places: 8, round: 'down' })).toBe('0.000000001');
  });
  it('keeps 18-place precision in the grouped integer part (no float)', () => {
    expect(fmtAmount('123456789012345678.123456789012345678', { places: 18 })).toBe('123,456,789,012,345,678.123456789012345678');
  });
  it('dash for unknown', () => {
    expect(fmtAmount(null)).toBe(UNKNOWN);
    expect(fmtAmount('1e5')).toBe(UNKNOWN);
  });
});

describe('fmtPctPoints', () => {
  it('is unknown, never zero, for a missing value', () => {
    expect(fmtPctPoints(null)).toBe(UNKNOWN);
    expect(fmtPctPoints('abc')).toBe(UNKNOWN);
  });
});

describe('fmtPct', () => {
  it('dash for unknown', () => {
    expect(fmtPct(null)).toBe(UNKNOWN);
    expect(fmtPct('nope')).toBe(UNKNOWN);
  });
});
