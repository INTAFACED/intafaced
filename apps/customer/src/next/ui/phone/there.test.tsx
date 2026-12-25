// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Live, Market, Plug, Position, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { makeSpot, ThereActs } from './there.tsx';

const partial = <T,>(fields: Partial<T>): T => fields as T;
const live = <T,>(value: T, old = false): Live<T> => still({ is: old ? 'old' : 'known', value, at: 1 });
// Catches: tapping a price on the phone offers a new position from an old empty list, or a new stop for an old trade.
it('keeps Alert available and only offers an order at a current price with current positions', () => {
  const market = 'ETH-PERP',
    a = partial<Asset>({ id: 'ETH', main: market, symbol: 'ETH' }),
    spot = makeSpot();
  spot.set('2900');
  const actions = (held: boolean, old: 'price' | 'positions' | null) => {
    const plug = partial<Plug>({
      markets: live([partial<Market>({ id: market, base: 'ETH', priceStep: () => '1' })]),
      quote: () => live(partial<Quote>({ mark: '3000' }), old === 'price'),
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
    return renderToStaticMarkup(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <ThereActs a={a} market={market} spot={spot} at={0} or={null} />
      </HouseIs.Provider>,
    );
  };
  expect(actions(true, null)).toContain('Stop here');
  expect(actions(false, null)).toContain('Long, wrong here');
  for (const old of ['price', 'positions'] as const)
    for (const held of [true, false]) {
      const words = actions(held, old);
      expect(words).toContain('Alert');
      expect(words).not.toMatch(/Stop here|wrong here|Take half/);
    }
});
