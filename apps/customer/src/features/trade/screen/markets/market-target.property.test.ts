import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { MarketData } from './deps';

/**
 * Where a Markets row (or its Buy/Trade button) goes, read from wherever the room keeps its selection logic (it moved from
 * screens/trade to features/trade/screen).
 */
const modules = import.meta.glob<{ marketTarget: typeof import('./select').marketTarget }>(
  ['./select.ts', '../../../../screens/trade/markets/select.ts'],
  { eager: true },
);
const [{ marketTarget }] = Object.values(modules) as [(typeof modules)[string]];

const pairPart = fc.stringMatching(/^[A-Z][A-Z0-9]{1,5}$/);
const quote = fc.constantFrom('USDC', 'USDT', 'USD', 'USDH');
/** The rooms a row may point at; any of them may be hidden by the build. */
const room = fc.constantFrom('desk', '/coin/:asset', '/trade/buy');

describe('marketTarget on a venue market, as a property', () => {
  // Catches: a venue market's row or Buy button pointing at the coin page or the Buy card, which read only our own book, find
  // no such market and send the trader straight back to Markets, so the row looks live but never opens. Types allow it because
  // the venue flag is optional and every target is a string, and the example case checks one market with nothing hidden.
  it("opens that market's spot desk in either mode, signed in or out, and nothing while the desk is hidden", () => {
    fc.assert(
      fc.property(
        pairPart,
        quote,
        fc.constantFrom('-', '/', '_'),
        fc.constantFrom('simple', 'pro'),
        fc.boolean(),
        fc.uniqueArray(room, { maxLength: 3 }),
        (base, q, joiner, mode, signedIn, hidden) => {
          const market: MarketData = {
            symbol: `${base}${joiner}${q}`,
            base,
            quote: q,
            orderable: true,
            tickSize: '0.01',
            lotSize: '0.0001',
            minAmount: null,
            listedAt: null,
            venue: true,
          };
          const desk = `/trade/spot/${base}-${q}`;
          const isHidden = (path: string) => (hidden as readonly string[]).includes(path === desk ? 'desk' : path);
          expect(marketTarget(market, mode, isHidden, signedIn)).toBe(hidden.includes('desk') ? null : desk);
        },
      ),
      { seed: Math.floor(Math.random() * 2 ** 31), includeErrorInReport: true },
    );
  });
});
