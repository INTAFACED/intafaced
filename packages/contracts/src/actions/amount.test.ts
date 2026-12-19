import { describe, expect, it } from 'vitest';
import { amountSchema, readAmount, readNumber } from './amount.js';

const market = { base: 'BTC', quote: 'USDC' };

describe('a typed number', () => {
  // Catches: "0,500" read as 500 or "1,2,3" as 123, so an order a thousand times the one typed; text is all the types see.
  it('reads separators by the agreed rule and refuses what could be read two ways', () => {
    const table: [string, string | null][] = [
      ['100', '100'],
      ['1,500', '1500'],
      ['1,000,000', '1000000'],
      ['$1,250.50', '1250.5'],
      ['1.500', '1.5'],
      ['0,5', '0.5'],
      ['0,500', '0.5'],
      ['00,500', '0.5'],
      ['1234,567', '1234.567'],
      ['1,0000', '1'],
      ['12.345,67', '12345.67'],
      ['.5', '0.5'],
      ['2k', '2000'],
      ['1.2345k', '1234.5'],
      ['0.000000000000000001', '0.000000000000000001'],
      ['0.0000000000000000001', null],
      ['1,2,3', null],
      ['12,34,567', null],
      ['1,5.3', null],
      ['1.250.000', null],
      ["1'000", null],
      ['1_000', null],
      ['1e5', null],
      ['-5', null],
      ['', null],
    ];
    for (const [typed, reads] of table) expect(readNumber(typed), typed).toBe(reads);
  });
});

describe('a typed amount', () => {
  // Catches: "buy 100 btc" read as 100 bitcoin when 100 dollars was meant, or the other way round: a 60,000-fold mistake nothing later can see.
  it('shows both readings of a number beside the coin, and picks none', () => {
    expect(readAmount('100 btc', market)).toEqual({
      read: 'two-ways',
      readings: [
        { value: '100', unit: 'quote' },
        { value: '100', unit: 'base' },
      ],
    });
    expect(readAmount('0.5BTC', market).read).toBe('two-ways');
  });

  // Catches: a bare number taken as coins instead of money.
  it('reads a bare number, and one that names the money, as money', () => {
    for (const typed of ['100', '$100', '100 usdc', '100 USD', '100 dollars', '$100 btc'])
      expect(readAmount(typed, market), typed).toEqual({ read: 'one-way', amount: { value: '100', unit: 'quote' } });
  });

  // Catches: an amount guessed from text that names another coin, two numbers, or nothing.
  it('reads nothing from another coin, two numbers, zero or no number', () => {
    for (const typed of ['100 eth', '1 000', '100 200 btc', '0', '0.0 btc', 'btc', ''])
      expect(readAmount(typed, market), typed).toEqual({ read: 'not-an-amount' });
  });

  // Catches: a JavaScript number, a minus or an exponent accepted from a link or a saved preset.
  it('is a positive decimal string with its unit', () => {
    for (const value of [100, '-1', '1e3', '0', '0.0', '', ' 1'])
      expect(amountSchema.safeParse({ value, unit: 'quote' }).success).toBe(false);
    expect(amountSchema.safeParse({ value: '100', unit: 'usd' }).success).toBe(false);
  });
});
