import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { copyMoney, openedFor } from './copy-money.js';

type Held = Parameters<typeof copyMoney>[1][number];
/** Bought for exactly 174.99: the exchange says 0.003901 for a price of 0.00390106…, which would make it 174.987157. */
const HELD = { symbol: 'kPEPE-PERP', side: 'long', size: a('44857'), entryPrice: a('0.003901'), markPrice: a('0.004') } as Held;

describe('what a copy paid for what it holds', () => {
  it('is what was really paid, also where the exchange cuts the price it names', () => {
    const long: Held = { ...HELD, unrealisedPnl: a('4.438') };
    expect(formatAmount(openedFor(long))).toBe('174.99');
    expect(formatAmount(openedFor({ ...long, side: 'short', unrealisedPnl: a('-4.438') }))).toBe('174.99');
    // What it lost on paper is gone already, and what it won there can't be used yet.
    expect(formatAmount(copyMoney(a('204.438'), [long]).own)).toBe('200');
    expect(formatAmount(openedFor({ ...long, markPrice: a('0.0039'), unrealisedPnl: a('-0.0477') }))).toBe('174.99');
  });
});
