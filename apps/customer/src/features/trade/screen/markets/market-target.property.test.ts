import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { MarketData } from './deps';

const modules = import.meta.glob<{ marketTarget: typeof import('./select').marketTarget }>(
  ['./select.ts', '../../../../screens/trade/markets/select.ts'],
  { eager: true },
);
const [{ marketTarget }] = Object.values(modules) as [(typeof modules)[string]];

const pairPart = fc.stringMatching(/^[A-Z][A-Z0-9]{1,5}$/);
const quote = fc.constantFrom('USDC', 'USDT', 'USD', 'USDH');
const room = fc.constantFrom('desk', '/coin/:asset', '/trade/buy');

describe('marketTarget on a venue market, as a property (#13380)', () => {
  // Catches: a venue market the simple buy can trade (a USDC pair, features/coin/screen/index.tsx) sent to the desk, so Trade's
  // simple list buries the coin page; or a pair only the desk trades sent to a coin page with no Buy. Types allow both,
  // since the venue flag is optional and every target is a string, and the example case checks one market with nothing hidden.
  it('opens the coin page or the Buy card where they can buy a USDC pair, else its spot desk, and nothing while every door is hidden', () => {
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
          const shown = (door: string) => !(hidden as readonly string[]).includes(door);
          const simple = mode === 'simple' && q === 'USDC';
          const expected =
            simple && signedIn && shown('/coin/:asset')
              ? `/coin/${base}?quote=${q}`
              : simple && shown('/trade/buy')
                ? `/trade/buy?asset=${base}`
                : shown('desk')
                  ? desk
                  : null;
          expect(marketTarget(market, mode, isHidden, signedIn)).toBe(expected);
        },
      ),
      { seed: Math.floor(Math.random() * 2 ** 31), includeErrorInReport: true },
    );
  });
});
