// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import type { Account, Draft, Live, Market, Plug, Preview, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { TradeForm } from './forms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 1 } as const;
    return { read: () => now, watch: () => () => undefined };
  };

// Catches: a first order whose $100 is read as what is bought and means what is lost, one without its stop, and one that changes for whoever traded before.
test.each([false, true])('a first order asks what it buys and says what its stop loses (ordered before: %s)', (ordered) => {
  localStorage.setItem('intafaced:switch:one-line', 'on');
  const asked: Draft[] = [],
    kept = new Map<string, unknown>(),
    asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'], future: 'BTC-PERP' }),
    quote = live(partial<Quote>({ mark: '100000', bid: '99999', ask: '100000', high24h: '101000', low24h: '99000', change24h: '0' })),
    plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: 'TEST', blocked: null }),
      account: live(partial<Account>({ equity: '800', free: '800', marginUsed: '0' })),
      money: partial<NonNullable<Plug['money']>>({ hasTraded: live(ordered) }),
      positions: live([]),
      orders: live([]),
      holdings: live([]),
      fills: live([]),
      past: live([]),
      markets: live([
        partial<Market>({
          id: 'BTC-PERP',
          base: 'BTC',
          quote: 'USDC',
          kind: 'perp',
          open: true,
          maxLeverage: 40,
          sizeStep: '0.00001',
          priceStep: () => '1',
          minValue: '10',
        }),
      ]),
      quote: () => quote,
      book: () => live({ bids: [], asks: [] }),
      candles: () => Object.assign(live([]), { older: async () => false }),
      kept: <T,>(name: string, first: T) => {
        let now = { is: 'known' as const, value: (kept.has(name) ? kept.get(name) : first) as T, at: 1 };
        const heard = new Set<() => void>();
        return {
          read: () => now,
          watch: (run: () => void) => (heard.add(run), () => void heard.delete(run)),
          set: (value: T) => {
            kept.set(name, value);
            now = { is: 'known', value, at: 2 };
            heard.forEach((run) => run());
          },
        };
      },
      preview: (draft) => (
        asked.push(draft),
        partial<Preview>({
          problems: [],
          size: '0.00099',
          value: '99',
          effect: 'opens',
          ifStop: '-3.10',
          liquidation: { before: null, after: null },
        })
      ),
      daily: partial<NonNullable<Plug['daily']>>({ asset: () => live(asset), assets: live([]) }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    named = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name),
    form = () => box.querySelector('.sh-body')!.getAttribute('data-loss');
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <TradeForm page={{ k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long', lever: 1 }} at={0} />
        </HouseIs.Provider>,
      ),
    );
    if (ordered) {
      expect(box.textContent).not.toContain('How much to buy');
      expect([form(), !!named('$100')]).toEqual([null, false]);
      return;
    }
    expect(box.textContent).toContain('How much to buy');
    expect(box.textContent).toMatch(/Stop loss 9\d,\d{3}\. You can use \$800\.00/);
    // Another way to count, and how often the price fell, wait under Details.
    expect([named('Worth'), named('Loss')]).toEqual([undefined, undefined]);
    // More than they have isn't offered.
    expect([!!named('$100'), !!named('$500'), !!named('$1,000')]).toEqual([true, true, false]);
    act(() => named('$100')!.click());
    const order = asked.at(-1) as Extract<Draft, { do: 'open' }>;
    expect(order).toMatchObject({ do: 'open', side: 'long', size: { in: 'quote', amount: '100' }, leverage: '1' });
    expect(Number(order.stop)).toBeGreaterThan(90_000);
    expect(Number(order.stop)).toBeLessThan(100_000);
    expect(box.textContent).toMatch(/Buys 0\.00099 BTC\. If BTC falls to 9\d,\d{3}, it sells for a loss of about \$3\.10, fees included/);
    act(() => named('Details')!.click());
    expect(named('Worth')!.getAttribute('aria-pressed')).toBe('true');
    act(() => named('Loss')!.click());
    expect(box.textContent).toContain('Loss at the stop loss');
    expect([form(), kept.get('phone:order-unit')]).toEqual(['simple', 'loss']);
  } finally {
    act(() => root.unmount());
    box.remove();
    localStorage.clear();
  }
});
