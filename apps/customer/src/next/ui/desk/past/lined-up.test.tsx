// @vitest-environment happy-dom
/** Which markets the small charts of a desk show that stands at a past candle. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import { Bench, useBench } from '../boxes/Boxes.tsx';
import { Engine, Shell } from '../core.tsx';
import { PastContext, type PastShown } from './now.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const markets = ['BTC', 'ETH', 'SOL', 'ZEC', 'HYPE', 'NEAR', 'ANT', 'PUMP', 'VVV', 'CRV'].map((coin) =>
  partial<Market>({ id: `${coin}-PERP`, base: coin, open: true, kind: 'perp', group: 'crypto' }),
);
/** So many of them have said what was traded. */
const desk = (known: number): Plug =>
  partial<Plug>({
    mode: 'practice',
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    markets: live(markets),
    quotes: live(Object.fromEntries(markets.slice(0, known).map((m, i) => [m.id, partial<Quote>({ volume24h: String(9_000 - i) })]))),
    quote: () => live(partial<Quote>({})),
    positions: live([]),
    orders: live([]),
    watchlist: { ...live([]), set() {} },
    candles: () => ({ ...live([]), older: async () => false }),
  });

it('gives each small chart a market of its own, though only the first price of that moment is here', async () => {
  // Catches: a replay whose small charts all show the large one again, because the other markets came a moment later.
  vi.stubGlobal('innerWidth', 5120);
  vi.stubGlobal('innerHeight', 1310);
  let shown: string[] = [];
  const Look = (): JSX.Element => {
      shown = useBench()
        .store.soon('BTC-PERP')
        .map((b) => b.market);
      return <i />;
    },
    root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root.render(
      <PastContext.Provider value={partial<PastShown>({ real: desk(markets.length) })}>
        <Engine.Provider value={desk(1)}>
          <Shell.Provider value={{ page: 'desk', market: 'BTC-PERP', popup() {}, go() {}, tell() {} } as never}>
            <Bench bolder>
              <Look />
            </Bench>
          </Shell.Provider>
        </Engine.Provider>
      </PastContext.Provider>,
    ),
  );
  expect(shown.length).toBeGreaterThan(1);
  expect(shown).not.toContain('BTC-PERP');
  expect(new Set(shown).size).toBe(shown.length);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
