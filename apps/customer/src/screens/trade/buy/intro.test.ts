import { describe, expect, it } from 'vitest';
import { buyCopy } from './copy';

// The intro is the same whichever coins are offered, so it names none: the coins are the ones the card lists.
describe('the Buy and sell intro', () => {
  it('names no coin', () => {
    const { t } = buyCopy.forLocale('en');
    for (const intro of [t('Buy crypto intro'), t('Sell crypto intro')])
      expect(intro).not.toMatch(/Bitcoin|Ether|\bBTC\b|\bETH\b|\bPURR\b/);
  });
});
