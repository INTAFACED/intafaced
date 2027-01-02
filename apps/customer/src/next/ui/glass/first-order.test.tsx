// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Account, Draft, Live, Market, Plug, Preview, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { TradeForm } from './stage-forms.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const reviewed = vi.hoisted(() => [] as unknown[]);
vi.mock('./stage-sure.tsx', () => ({
  Review: ({ draft }: { draft: unknown }) => (reviewed.push(draft), null),
  Ends: () => null,
  OrderSlip: () => null,
  ReviewSale: () => null,
}));

const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: 1 } as const;
    return { read: () => now, watch: () => () => undefined };
  };

// Catches: a first order that goes to the review without its stop, one that offers more than they can pay, and a form that changes for whoever traded before.
test.each([false, true])('on the laptop a first order asks one thing and keeps its stop (ordered before: %s)', (ordered) => {
  const asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'], future: 'BTC-PERP' }),
    quote = live(partial<Quote>({ mark: '100000', bid: '99999', ask: '100000', high24h: '101000', low24h: '99000', change24h: '0' })),
    plug = partial<Plug>({
      mode: 'practice',
      who: live({ as: 'person', name: 'TEST', blocked: null }),
      account: live(partial<Account>({ equity: '800', free: '800', marginUsed: '0', hasPlacedOrder: ordered })),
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
      preview: () =>
        partial<Preview>({
          problems: [],
          size: '0.00099',
          value: '99',
          effect: 'opens',
          ifStop: '-3.10',
          before: { equity: '800', free: '800', marginUsed: '0' },
          after: { equity: '800', free: '700', marginUsed: '99' },
          liquidation: { before: null, after: null },
        }),
      daily: partial<NonNullable<Plug['daily']>>({ asset: () => live(asset), assets: live([]) }),
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    named = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name);
  reviewed.length = 0;
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <TradeForm id="BTC" market="BTC-PERP" side="long" />
        </HouseIs.Provider>,
      ),
    );
    if (ordered) {
      expect(box.textContent).not.toContain('How much to buy');
      expect([!!box.querySelector('.ends'), !!named('$5,000')]).toEqual([true, true]);
      return;
    }
    expect(box.textContent).toContain('Buy Bitcoin');
    expect(box.textContent).toContain('How much to buy');
    expect(box.textContent).toContain('Stop loss 98,000. It closes the trade by itself there.');
    expect([!!named('$100'), !!named('$500'), !!named('$1,000')]).toEqual([true, true, false]);
    expect(box.querySelector('.ends, .lever-box, .f-when')).toBeNull();
    act(() => named('$100')!.click());
    expect(box.textContent).toMatch(/Buys 0\.00099 BTC\. If BTC falls to 98,000, it sells for a loss of about \$3\.10, fees included/);
    act(() => box.querySelector<HTMLButtonElement>('button.press')!.click());
    expect(reviewed.at(-1) as Draft).toMatchObject({
      do: 'open',
      side: 'long',
      size: { in: 'quote', amount: '100' },
      leverage: '1',
      stop: '98000',
    });
    act(() => named('Details')!.click());
    expect(box.querySelectorAll('.ends, .lever-box, .f-when')).toHaveLength(3);
    act(() => named('Details')!.click());
    expect(box.querySelector('.f-when')).toBeNull();
    // An order that waits for a price isn't what the one sentence says, so its form can't be folded away again.
    act(() => named('Details')!.click());
    act(() => named('Limit')!.click());
    expect(box.querySelector('.f-when')).not.toBeNull();
    expect(named('Details')).toBeUndefined();
  } finally {
    act(() => root.unmount());
    box.remove();
    localStorage.clear();
  }
});
