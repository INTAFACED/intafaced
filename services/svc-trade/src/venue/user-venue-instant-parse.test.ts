import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { parseInstantOrderMaxQuote } from './user-venue-door.js';

describe('TRADE_INSTANT_ORDER_MAX_QUOTE at start-up', () => {
  it('blank is no value; a positive decimal is the value; zero or a word stops the boot', () => {
    expect(parseInstantOrderMaxQuote('')).toBeNull();
    expect(parseInstantOrderMaxQuote('  ')).toBeNull();
    expect(parseInstantOrderMaxQuote('10000')).toBe(parseAmount('10000'));
    expect(() => parseInstantOrderMaxQuote('0')).toThrow();
    expect(() => parseInstantOrderMaxQuote('lots')).toThrow();
  });
});
