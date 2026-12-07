import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { TRADE_ERROR_CATALOGUE } from '@intafaced/contracts/trade-errors';
import { tradeErrorsCopy, causeKey } from './trade-errors-copy';

describe('order error catalogue page', () => {
  it('names each cause in its own words, in every written language', () => {
    for (const locale of ['en', 'es', 'fr'] as const) {
      const { t } = tradeErrorsCopy.forLocale(locale);
      const words = TRADE_ERROR_CATALOGUE.map((e) => t(causeKey(e.cause)));
      expect(new Set(words).size, locale).toBe(words.length);
    }
    expect(tradeErrorsCopy.coverage('es').missing).toEqual([]);
    expect(tradeErrorsCopy.coverage('fr').missing).toEqual([]);
  });
});
