// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Live, Market, Plug, Position, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { makeSpot, There, ThereActs } from './there.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const live = <T,>(value: T, old = false): Live<T> => still({ is: old ? 'old' : 'known', value, at: 1 });
// Catches: tapping a price on the phone offers a new position from an old empty list, or a new stop for an old trade.
it('keeps Alert available and only offers an order at a current price with current positions', () => {
  const market = 'ETH-PERP',
    a = partial<Asset>({ id: 'ETH', main: market, symbol: 'ETH' }),
    spot = makeSpot();
  const idle = makeSpot();
  spot.set('2900');
  const actions = (held: boolean, old: 'price' | 'positions' | null) => {
    const quote = live(partial<Quote>({ mark: '3000' }), old === 'price');
    const plug = partial<Plug>({
      markets: live([partial<Market>({ id: market, base: 'ETH', priceStep: () => '1' })]),
      quote: () => quote,
      positions: live(
        held ? [partial<Position>({ market, mark: '3000', side: 'long', size: '1', guardsRead: 'known' })] : [],
        old === 'positions',
      ),
      account: still({ is: 'loading' }),
      orders: live([]),
      holdings: live([]),
      whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
      preview: () => partial<ReturnType<Plug['preview']>>({ problems: [], fromEntry: '-100' }),
    });
    const box = document.createElement('div'),
      root = createRoot(box);
    try {
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <There a={a} market={market} spot={idle} />
            <ThereActs a={a} market={market} spot={spot} at={0} or={null} />
          </HouseIs.Provider>,
        ),
      );
      return box.textContent ?? '';
    } finally {
      act(() => root.unmount());
    }
  };
  expect(actions(true, null)).toContain('Stop here');
  expect(actions(false, null)).toContain('Long, wrong here');
  expect(actions(false, null)).toContain('It sizes the trade.');
  for (const old of ['price', 'positions'] as const)
    for (const held of [true, false]) {
      const words = actions(held, old);
      expect(words).toContain('Alert');
      expect(words).not.toMatch(/Stop here|wrong here|Take half|It sizes the trade/);
    }
});
