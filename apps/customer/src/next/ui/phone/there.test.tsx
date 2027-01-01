// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Holding, Live, Market, Order, Plug, Position, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Gap } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { makeSpot, There, ThereActs, ThereSays } from './there.tsx';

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
  expect(actions(false, null)).toContain('Tap a stop price to calculate size.');
  for (const old of ['price', 'positions'] as const)
    for (const held of [true, false]) {
      const words = actions(held, old);
      expect(words).toContain('Alert');
      expect(words).not.toMatch(/Stop here|wrong here|Take half|Tap a stop price to calculate size/);
    }
});

// Catches: the same coin outside the account moved the chart's projected total as well (#17994).
it('a price on the chart moves only the coins included in the balance', () => {
  const a = partial<Asset>({ id: 'ETH', symbol: 'ETH', main: 'ETH/USDC' }),
    spot = makeSpot(),
    box = document.createElement('div'),
    root = createRoot(box);
  spot.set('99');
  const project = (aside: boolean) => {
    const quote = live(partial<Quote>({ mark: '100' }));
    const plug = partial<Plug>({
      markets: live([]),
      quote: () => quote,
      positions: live([]),
      orders: live([]),
      account: live(partial<Account>({ everything: aside ? '100' : '600' })),
      holdings: live([
        partial<Holding>({ asset: 'ETH', where: 'trading', amount: '1', value: '100', price: '100' }),
        partial<Holding>({
          asset: 'ETH',
          where: 'wallet',
          amount: '5',
          value: '500',
          price: '100',
          ...(aside ? { aside: true as const } : {}),
        }),
      ]),
    });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <ThereSays a={a} market={null} spot={spot} />
        </HouseIs.Provider>,
      ),
    );
    return box.textContent;
  };
  try {
    expect(project(false)).toContain('$594.00');
    expect(project(true)).toContain('$99.00');
  } finally {
    act(() => root.unmount());
  }
});

// Catches: a price on a coin's chart that says nothing of the order that waits there and opens a trade on the way (#19144).
it('counts an order that opens a trade before that price, and only once it fills', () => {
  const market = 'XRP-PERP',
    a = partial<Asset>({ id: 'XRP', symbol: 'XRP', main: market }),
    spot = makeSpot(),
    box = document.createElement('div'),
    root = createRoot(box),
    quote = live(partial<Quote>({ mark: '0.8' }));
  const plug = partial<Plug>({
    markets: live([partial<Market>({ id: market, base: 'XRP', kind: 'perp', priceStep: () => '0.0001' })]),
    quote: () => quote,
    positions: live([]),
    holdings: live([]),
    account: live(partial<Account>({ everything: '1000' })),
    orders: live([partial<Order>({ id: 'x1', market, side: 'buy', kind: 'limit', size: '657', filled: '0', price: '0.76' })]),
    whatIf: (prices) => {
      const fills = Number(prices[market]) <= 0.76,
        ends = Number(prices[market]) < 0.7 ? 'liquidation' : 'stop';
      return {
        change: fills ? '-14.98' : '0',
        equity: null,
        openProfit: '0',
        free: null,
        positions: [],
        opened: fills ? [{ market, profit: '-14.98', met: [{ what: ends, price: '0.7405' }], ends }] : [],
      };
    },
    preview: () => partial<ReturnType<Plug['preview']>>({ problems: [], fromEntry: '-10' }),
    book: () => still({ is: 'loading' }),
    candles: () => ({ ...still<never>({ is: 'loading' }), older: async () => false }),
  });
  const at = (price: string) => {
    act(() => spot.set(price));
    return box.textContent;
  };
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <There a={a} market={market} spot={spot} />
      </HouseIs.Provider>,
    ),
  );
  expect(at('0.72')).toContain('$985.02');
  expect(at('0.72')).toContain('Your order that waits fills on the way, and its stop closes it.');
  expect(at('0.69')).toContain('fills on the way, and the exchange closes it by force at 0.7405.');
  expect(at('0.78')).not.toContain('Everything you’d have');
  act(() => root.unmount());
});

// Catches: while the wallet or Spending couldn't be read, "Everything you’d have" counted the trading account alone and didn't say so (#19365).
it('tells everything they’d have only while all of it is read', () => {
  const a = partial<Asset>({ id: 'ETH', symbol: 'ETH', main: 'ETH/USDC' }),
    spot = makeSpot();
  spot.set('99');
  const says = (account: Partial<Account>, gaps: readonly Gap[] = []) => {
    const box = document.createElement('div'),
      root = createRoot(box),
      quote = live(partial<Quote>({ mark: '100' }));
    const plug = partial<Plug>({
      markets: live([]),
      quote: () => quote,
      positions: live([]),
      orders: live([]),
      account: live(partial<Account>(account)),
      holdings: live([partial<Holding>({ asset: 'ETH', where: 'trading', amount: '1', value: '100', price: '100' })]),
      money: partial<NonNullable<Plug['money']>>({ gaps: live(gaps) }),
      candles: () => ({ ...still<never>({ is: 'loading' }), older: async () => false }),
    });
    try {
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <There a={a} market={null} spot={spot} />
            <i>
              <ThereSays a={a} market={null} spot={spot} />
            </i>
          </HouseIs.Provider>,
        ),
      );
      return [box.querySelector('.t-big')!.textContent, box.querySelector(':scope > i')!.textContent];
    } finally {
      act(() => root.unmount());
    }
  };
  expect(says({ equity: '400', everything: '600' })).toEqual(['Everything you’d have$599.00−$1.00', '−$1.00 · $599.00']);
  expect(says({ equity: '400' })).toEqual(['Everything you’d have–−$1.00', '−$1.00']);
  const wallet = partial<Gap>({ id: 'wallet-base', words: 'Your wallet on Base couldn’t be read' });
  expect(says({ equity: '400', everything: '600' }, [wallet])).toEqual(['Everything you’d have–−$1.00', '−$1.00']);
});
