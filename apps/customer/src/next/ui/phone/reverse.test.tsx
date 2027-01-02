// @vitest-environment happy-dom
/** Reverse on the phone, from the menu of an open trade to its review, with the figures of the real engine, and the same word on the desk. TEST figures. */
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import { exchange } from '../../live/orders/exchange.testkit.ts';
import type { Draft, Market, Plug, Position, Reviewed } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { Engine, Shell } from '../desk/core';
import { Review as DeskReview } from '../desk/Review';
import { PhoneCoin } from './coin.tsx';
import { Opens, type Any } from './opens.ts';
import { PhoneSure } from './sure.tsx';

vi.mock('./candles.tsx', () => ({ PhoneCandles: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
vi.mock('../desk/parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-01-02T12:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  if (!document.fonts) Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
});
afterEach(() => void vi.useRealTimers());

const BTC = 'BTC-PERP',
  partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T) => still({ is: 'known', value, at: Date.now() } as const);
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}

// Catches: "Turn around" in the phone's menu and "Hold to turn BTC around" in its review, for what the desk calls Reverse (project-state#6069).
it.each([
  ['long', 'short', '48000', '53000', '52,000', '47,000'],
  ['short', 'long', '52000', '47000', '48,000', '53,000'],
] as const)(
  'a %s is reversed under one name, and its review says what closes and what opens',
  async (side, other, stop, target, sl, tp) => {
    const tab = exchange().tab(),
      reviewed = async (draft: Draft): Promise<Reviewed> => {
        const made = await running(tab.review(draft));
        if ('refused' in made) throw new Error(made.words);
        return made;
      };
    const size = { in: 'base', amount: '0.4' } as const;
    await running(tab.send(await reviewed({ do: 'open', market: BTC, side, size, kind: 'market', stop, target })));
    const flip = { do: 'flip', market: BTC } as const,
      made = await reviewed(flip),
      btc = partial<Asset>({
        id: 'BTC',
        symbol: 'BTC',
        name: 'Bitcoin',
        group: 'crypto',
        main: BTC,
        future: BTC,
        own: null,
        markets: [BTC],
      }),
      waits = still<never>({ is: 'loading' }),
      quote = live({ mark: '50000' }) as never,
      send = vi.fn(),
      open = vi.fn<(page: Any | null) => void>(),
      plug = partial<Plug>({
        mode: 'test',
        who: live({ as: 'person', name: null, blocked: null }) as never,
        account: live({ equity: '80000', free: '80000', marginUsed: '0' }) as never,
        markets: live([partial<Market>({ id: BTC, base: 'BTC', quote: 'USDC', name: 'Bitcoin', kind: 'perp', priceStep: () => '1' })]),
        positions: live([
          partial<Position>({
            ...{ market: BTC, side, size: '0.4', entry: '50000', mark: '50000', value: '20000', profit: '0', share: '0', margin: '1000' },
            ...{
              leverage: '20',
              marginMode: 'cross',
              liquidation: null,
              room: null,
              stop: null,
              target: null,
              guards: [],
              guardsRead: 'known',
            },
            ...{ paid: null, openedAt: 0 },
          }),
        ]),
        ...Object.fromEntries(
          ['orders', 'fills', 'holds', 'told', 'holdings', 'dangers', 'trades', 'events', 'past'].map((name) => [name, live([])]),
        ),
        watchlist: { ...live([]), set: () => undefined },
        lately: live({}) as never,
        quote: () => quote,
        quotes: live({ [BTC]: { mark: '50000' } }) as never,
        book: () => live({ bids: [], asks: [] }) as never,
        preview: () => made.preview,
        review: async () => ({ ...made, until: Date.now() + 30_000 }),
        send,
        daily: partial<MarketsPart>({
          assets: live([btc]),
          asset: () => live(btc),
          alerts: { ...waits, ways: waits } as never,
          lists: waits as never,
          inbox: waits as never,
          board: waits,
          find: () => [],
        }),
      });
    const times = new Times(plug, false),
      box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box),
      show = async (what: ReactNode) => {
        await act(async () =>
          root.render(
            <Engine.Provider value={plug}>
              <Shell.Provider value={{ review: () => undefined, tell: () => undefined, market: BTC } as never}>
                <HouseIs.Provider value={partial<House>({ plug, times, open: () => undefined })}>
                  <Opens.Provider value={open}>{what}</Opens.Provider>
                </HouseIs.Provider>
              </Shell.Provider>
            </Engine.Provider>,
          ),
        );
        for (let i = 0; i < 20; i += 1) await act(async () => vi.advanceTimersByTimeAsync(50));
      },
      press = (name: string) =>
        act(async () => [...box.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!.click());
    await show(<PhoneCoin key="coin" id="BTC" at={0} />);
    await press('More');
    await press('Reverse');
    expect(open.mock.calls.map(([page]) => page)).toEqual([{ k: 'sure', draft: flip }]);

    const essentials = [
      `Reverse 0.4 BTC · ${side} → ${other}`,
      `Close first0.4 BTC ${side} · Market`,
      `Then open0.4 BTC ${other} · Market`,
      'Worst exit',
      'Worst entry',
      `Stop loss ${sl} · Est. loss`,
      `Take profit ${tp} · Est. PnL`,
    ];
    await show(<PhoneSure key="sure" draft={flip} at={0} />);
    expect(box.querySelector('.s-head b')?.textContent).toBe('Reverse BTC');
    expect(box.querySelector('button.hold')?.textContent).toMatch(/^(Hold to reverse BTC)+$/);
    for (const one of [...essentials, ...made.preview.orderSummary!.notes]) expect(box.textContent).toContain(one);
    expect(box.textContent).not.toMatch(/turn .*around/i);

    await show(<DeskReview key="desk" draft={flip} close={() => undefined} accepted={() => undefined} />);
    for (const one of essentials) expect(box.textContent).toContain(one);
    expect(box.textContent).not.toMatch(/turn .*around/i);
    expect(send).not.toHaveBeenCalled();
    times.close();
    await act(async () => root.unmount());
    box.remove();
  },
);
