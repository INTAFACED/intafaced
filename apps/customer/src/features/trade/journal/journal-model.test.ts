import { describe, expect, it } from 'vitest';
import type { JournalTrade } from '@intafaced/contracts/trade-journal-procedures';
import { tradePrice } from './journal-model';

// The beta short's exit, a size-weighted average of fills priced to 0.1, read "1,407.208333333333333333";
// the journal shows it to the fills' own step.
describe('a trade price as the journal shows it', () => {
  const fills = (...prices: string[]) => ({ fills: prices.map((price) => ({ price })) }) as Pick<JournalTrade, 'fills'>;

  it('rounds the beta short’s exit to its fills’ step', () => {
    expect(tradePrice('1407.208333333333333333', fills('1407.1', '1407.3', '1407.2'))).toBe('1407.2');
  });

  it('rounds half away from zero, to the finest step among the fills', () => {
    expect(tradePrice('1407.25', fills('1407', '1407.5'))).toBe('1407.3');
    expect(tradePrice('0.123456789', fills('0.1235', '0.12'))).toBe('0.1235');
    expect(tradePrice('60100', fills('60100', '60100'))).toBe('60100');
  });

  it('keeps a price already on the step exactly', () => {
    expect(tradePrice('1409.9', fills('1409.9', '1402.55'))).toBe('1409.9');
  });
});
