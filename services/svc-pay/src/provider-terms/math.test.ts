import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { ProviderFeeLine, ProviderRounding } from '@intafaced/contracts/pay-provider-terms-procedures';
import { contractedFee, reserveHeld, type RollingReserve } from './math.js';

const usd = (percent: string, fixed = '0'): ProviderFeeLine => ({ assetCode: 'USD', decimals: 2, percent, fixed });
const fee = (amount: string, line: ProviderFeeLine, rounding: ProviderRounding) =>
  formatAmount(contractedFee(parseAmount(amount), line, rounding));

describe('provider fee', () => {
  // Catches: a contracted fee one minor unit off the provider's own figure (a tie broken the wrong way, the fixed part
  // dropped, the wrong minor unit), which breaks reconciliation to the cent; every input is a valid string, so types,
  // schemas and lint pass, and the property test only bounds the error to half a unit, not which way a tie goes.
  it('charges the percentage plus the fixed amount in the provider’s minor unit, rounded by its rule', () => {
    expect(fee('100', usd('2.9', '0.3'), 'half_up')).toBe('3.2');
    expect(fee('0', usd('2.9', '0.3'), 'half_up')).toBe('0.3');
    expect(fee('1000', { assetCode: 'JPY', decimals: 0, percent: '3.6', fixed: '0' }, 'down')).toBe('36');
    expect(fee('1', { assetCode: 'USDC', decimals: 18, percent: '0.0001', fixed: '0.000000000000000001' }, 'down')).toBe(
      '0.000001000000000001',
    );
    expect(fee('10.05', usd('2.9'), 'down')).toBe('0.29');
    expect(fee('10.05', usd('2.9'), 'up')).toBe('0.3');
    expect(fee('0.5', usd('1'), 'half_up')).toBe('0.01');
    expect(fee('0.5', usd('1'), 'half_even')).toBe('0');
    expect(fee('1.5', usd('1'), 'half_even')).toBe('0.02');
    expect(fee('2.5', usd('1'), 'half_up')).toBe('0.03');
    expect(fee('2.5', usd('1'), 'half_even')).toBe('0.02');
  });
});

describe('provider reserve', () => {
  const gross: RollingReserve = { kind: 'rolling', percent: '10', holdDays: 90, basis: 'gross' };
  const net: RollingReserve = { ...gross, basis: 'net' };

  // Catches: the reserve taken from the gross when the contract says net (or the reverse), or a negative net producing
  // a negative hold; both bases are the same type, so only arithmetic on real figures tells them apart.
  it('holds a share of the gross or of the amount after the fee, and nothing on a net below zero', () => {
    const amount = parseAmount('100');
    const charged = parseAmount('3.2');
    expect(formatAmount(reserveHeld({ amount, fee: charged, reserve: gross, decimals: 2, rounding: 'half_up' }))).toBe('10');
    expect(formatAmount(reserveHeld({ amount, fee: charged, reserve: net, decimals: 2, rounding: 'half_up' }))).toBe('9.68');
    expect(reserveHeld({ amount: parseAmount('0.1'), fee: parseAmount('0.3'), reserve: net, decimals: 2, rounding: 'up' })).toBe(0n);
  });
});
