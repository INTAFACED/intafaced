import { describe, expect, it } from 'vitest';
import { futuresVenueCopy } from './venue-copy';
import { flattenHowWords } from './flatten-words';

// The line under Flatten everything never says "cancels your 1 open orders" or "closes your 0 positions".
const en = futuresVenueCopy.forLocale('en');

describe('the line under Flatten everything says each count with its noun', () => {
  it('nothing to cancel or close', () => {
    expect(flattenHowWords(en, 0, 0, '1')).toBe('Nothing to cancel or close.');
  });

  it.each([
    [1, 'Hold 0.65 s: cancels your 1 open order. You hold no position to close.'],
    [2, 'Hold 0.65 s: cancels your 2 open orders. You hold no position to close.'],
  ])('%i open orders and no position', (orders, line) => {
    expect(flattenHowWords(en, orders, 0, '1')).toBe(line);
  });

  it.each([
    [1, 'Hold 0.65 s: closes your 1 position reduce-only at market, within 1% of the mark. You have no open order to cancel.'],
    [2, 'Hold 0.65 s: closes your 2 positions reduce-only at market, within 1% of the mark. You have no open order to cancel.'],
  ])('no open order and %i positions', (positions, line) => {
    expect(flattenHowWords(en, 0, positions, '1')).toBe(line);
  });

  it.each([
    [1, 1, 'cancels your 1 open order and closes your 1 position'],
    [1, 2, 'cancels your 1 open order and closes your 2 positions'],
    [2, 1, 'cancels your 2 open orders and closes your 1 position'],
    [2, 2, 'cancels your 2 open orders and closes your 2 positions'],
  ])('%i open orders and %i positions', (orders, positions, words) => {
    expect(flattenHowWords(en, orders, positions, '0.5')).toBe(`Hold 0.65 s: ${words} reduce-only at market, within 0.5% of the mark.`);
  });

  it('an unread close slippage shows a dash, not a number', () => {
    expect(flattenHowWords(en, 0, 1, null)).toContain('within —% of the mark');
  });
});
