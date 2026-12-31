import { expect, it } from 'vitest';
import type { Market, Quote } from '../../plug.ts';
import { fresh, type Prices } from './fresh.ts';
import { PAGES } from './pages.ts';

const known = <T>(value: unknown) => ({ read: () => ({ is: 'known' as const, value: value as T, at: 0 }), watch: () => () => undefined }),
  at = (mark: string): Prices => ({
    markets: known<readonly Market[]>([
      { id: 'ETH/USDC', base: 'ETH', kind: 'spot', priceStep: () => '1' },
      { id: 'ETH', base: 'ETH', kind: 'perp', priceStep: () => '0.1' },
    ]),
    quotes: known<Readonly<Record<string, Quote>>>({ ETH: { mark } }),
  }),
  idea = { words: '🚀 LONG $ETH SL {-1.5} TP {3.2} risk $100', of: 'ETH', at: [0, 0, 0, 0] } as const;

// Catches: an example whose stop lies above the market, because its prices are those of the day the film was made.
it('gives an example the prices of the moment, and distances while the price is not known', () => {
  expect(fresh(idea, at('1532.9'))).toBe('🚀 LONG $ETH SL 1509.9 TP 1582 risk $100');
  expect(fresh(idea, at('4000'))).toBe('🚀 LONG $ETH SL 3940 TP 4128 risk $100');
  expect(fresh(idea)).toBe('🚀 LONG $ETH SL 1.5% TP 3.2% risk $100');
});

it('leaves no written price in any example', () => {
  for (const { words } of PAGES.flatMap((page) => page.tries ?? [])) expect(words.replace('$100', '')).not.toMatch(/\b\d,?\d{3}\b/);
});
