import { describe, expect, it } from 'vitest';
import { futuresVenueCopy } from './venue-copy';
import { flattenHowWords } from './flatten-words';

const en = futuresVenueCopy.forLocale('en');

describe('the line under Flatten everything says each count with its noun', () => {
  it('an unread close slippage shows a dash, not a number', () => {
    expect(flattenHowWords(en, 0, 1, null)).toContain('within —% of the mark');
  });
});
