// @vitest-environment happy-dom
/** A price read before the connection went says so wherever the phone shows it over the room's own line (#20642). TEST figures. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import { clockTime } from '../../base/shared.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Known, Market, Plug, Quote, Who } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { CoinSlim, PhoneCoin } from './coin.tsx';
import { Top } from './forms.tsx';
import { PhoneHome } from './home.tsx';

vi.mock('./candles.tsx', () => ({ PhoneCandles: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => ({ is: 'known', value, at: 1 }) as const;
// Midday, so that no step crosses into another day.
const NOON = new Date(2026, 11, 30, 12, 0).getTime(),
  MIN = 60_000;
const btc = partial<Asset>({
  id: 'BTC',
  symbol: 'BTC',
  name: 'Bitcoin',
  group: 'crypto',
  main: 'BTC-PERP',
  future: 'BTC-PERP',
  own: null,
  markets: ['BTC-PERP'],
  about: null,
});
const figures = partial<Quote>({ mark: '48816', change24h: '0.0169' });

let box: HTMLElement, root: Root;
let online = true;
const net = (to: boolean) =>
  act(() => {
    online = to;
    window.dispatchEvent(new Event(to ? 'online' : 'offline'));
  });
beforeAll(() => {
  if (!document.fonts) Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});
beforeEach(() => {
  online = true;
  vi.setSystemTime(NOON);
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
afterAll(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function draw(what: ReactNode, first: Known<Quote> = { is: 'known', value: figures, at: NOON }, home = false) {
  const quote = cell<Quote>(first),
    quotes = cell<Readonly<Record<string, Quote>>>({ is: 'known', value: {}, at: NOON });
  const plug = partial<Plug>({
    who: still(known(partial<Who>({ as: 'person', name: 'TEST', blocked: null }))),
    markets: still(known([partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', priceStep: () => '1' })])),
    quotes,
    quote: () => quote,
    lately: still(known({})),
    positions: still(known([])),
    holdings: still(known([])),
    account: still(known(partial<Account>({ equity: '1000', free: '1000' }))),
    orders: still(known([])),
    dangers: still(known([])),
    trades: still(known([])),
    holds: still(known([])),
    fills: still(known([])),
    events: still(known([])),
    past: still(known([])),
    worth: () => still(known([])),
    change: () => still({ is: 'loading' }),
    watchlist: { ...still<readonly string[]>(known([])), set: vi.fn() },
    preview: () => null as never,
    previewChanges: still(known(0)),
    ...(home
      ? {}
      : {
          daily: partial<MarketsPart>({
            assets: still(known([btc])),
            asset: () => still(known(btc)),
            board: still(known({ rows: {}, groups: [] })),
          }),
        }),
  });
  const times = new Times(plug, false);
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, times, open: vi.fn() })}>{what}</HouseIs.Provider>));
  return {
    set: (next: Known<Quote>) =>
      act(() => {
        quote.set(next);
        quotes.set('value' in next ? { ...next, value: {} } : next);
      }),
    end: () => times.close(),
  };
}
const note = () => box.querySelector('.c-aged')?.textContent ?? null;

// Catches: offline, "$48,816 +1.69% in 24h" on the page with Long and Short on it, and nothing that says it is old.
it.each([
  ['a coin’s page', <PhoneCoin key="c" id="BTC" at={0} />, '48,816'],
  ['its slim head once it is scrolled', <CoinSlim key="s" id="BTC" />, '48,816'],
  ['the form for Long and Short', <Top key="t" face={null} name="Long BTC" sub="" market="BTC-PERP" />, '48,816'],
])('says on %s that its price is old, however long the connection is away', (_, what, price) => {
  const page = draw(what);
  expect(box.textContent).toContain(price);
  expect(note()).toBeNull();
  // Prices went on for ten minutes at the same figure, so only their time is new.
  const last = NOON + 10 * MIN;
  vi.setSystemTime(last);
  page.set({ is: 'known', value: figures, at: last });
  net(false);
  const words = `Offline, prices of ${clockTime(last)}`;
  expect(note()).toBe(words);
  for (const later of [1, 5, 240]) {
    vi.setSystemTime(last + later * MIN);
    page.set({ is: 'old', value: figures, at: last });
    expect(note()).toBe(words);
    expect(box.querySelector('.c-aged')!.classList).toContain('warn');
  }
  expect(box.textContent).toContain(price);
  // The line is back and the prices aren't yet.
  net(true);
  expect(note()).toBe(`Prices of ${clockTime(last)}`);
  page.set({ is: 'known', value: figures, at: Date.now() });
  expect(note()).toBeNull();
  page.end();
});

it('says "Offline" where no price has come yet, and online leaves "No price right now" to the page', () => {
  const page = draw(<PhoneCoin id="BTC" at={0} />, { is: 'loading' });
  expect(note()).toBeNull();
  net(false);
  expect(note()).toBe('Offline');
  net(true);
  page.set({ is: 'unknown', why: 'TEST' });
  expect(note()).toBeNull();
  expect(box.textContent).toContain('No price right now');
  page.end();
});

// Catches: the room's line naming the minute of the first price of the visit in the seconds after the connection goes.
it('names the same minute in the room’s own line', () => {
  const page = draw(<PhoneHome under={false} />, undefined, true),
    last = NOON + 10 * MIN;
  vi.setSystemTime(last);
  page.set({ is: 'known', value: figures, at: last });
  net(false);
  expect(box.querySelector('.feed')!.textContent).toBe(`Offline, prices of ${clockTime(last)}`);
  page.end();
});

// Catches: on the beta, 20 seconds offline, "prices of 00:57" in the slim head and "00:58" under the price. A last price still came in after the
// connection went, and only what was drawn again for another reason told its time.
it('names one minute everywhere when a last price still comes in offline', () => {
  const page = draw(
    <>
      <PhoneCoin id="BTC" at={0} />
      <CoinSlim id="BTC" />
    </>,
  );
  net(false);
  const last = NOON + MIN;
  vi.setSystemTime(last);
  page.set({ is: 'known', value: figures, at: last });
  const words = `Offline, prices of ${clockTime(last)}`;
  expect([...box.querySelectorAll('.c-aged')].map((one) => one.textContent)).toEqual([words, words]);
  page.end();
});
