// @vitest-environment happy-dom
/** A price read before the connection went says so wherever the phone shows it over the room's own line (#20642). TEST figures. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import { isWaking } from '../../base/prices.ts';
import { clockTime } from '../../base/shared.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Draft, Known, Market, Order, Plug, Preview, Quote, Said, Who } from '../../plug.ts';
import type { Asset, Figures, Found, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { DraftSum } from '../glass/sums.tsx';
import { TwoDoors } from '../first/doors.tsx';
import type { First } from '../first/entry.ts';
import { OrderIs } from '../columns/lists.tsx';
import { CoinSlim, PhoneCoin } from './coin.tsx';
import { Top } from './forms.tsx';
import { Dock } from './dock.tsx';
import { PhoneHome } from './home.tsx';

vi.mock('./candles.tsx', () => ({ PhoneCandles: () => null }));
vi.stubGlobal('reportError', (e: unknown) => {
  throw e;
});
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
const waits = still<never>({ is: 'loading' });
const unread = { equity: null, free: null, marginUsed: null };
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

function draw(
  what: ReactNode | ((plug: Plug) => ReactNode),
  first: Known<Quote> = { is: 'known', value: figures, at: NOON },
  home = false,
) {
  const quote = cell<Quote>(first),
    quotes = cell<Readonly<Record<string, Quote>>>({ is: 'known', value: {}, at: NOON });
  const plug = partial<Plug>({
    who: still(known(partial<Who>({ as: 'person', name: 'TEST', blocked: null }))),
    markets: still(
      known([partial<Market>({ id: 'BTC-PERP', base: 'BTC', name: 'Bitcoin', quote: 'USDC', kind: 'perp', priceStep: () => '1' })]),
    ),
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
    preview: () => partial<Preview>({ problems: [], price: '48816', size: '0.01', before: unread, after: unread }),
    book: () => still({ is: 'loading' }),
    say: () => partial<Said>({ draft: null, parts: [], problems: [], next: [] }),
    previewChanges: still(known(0)),
    ...(home
      ? {}
      : {
          daily: partial<MarketsPart>({
            assets: still(known([btc])),
            asset: () => still(known(btc)),
            alerts: { ...waits, ways: waits } as never,
            lists: waits as never,
            inbox: waits as never,
            board: still(
              known({
                rows: { BTC: partial<Figures>({ day: '0.0169', counts: true }) },
                groups: [{ group: 'crypto', count: 3, rose: 2, fell: 1, middle: '0.0169', volume: '1' }],
              }),
            ),
            find: (words) => (/btc|bitcoin/i.test(words) ? [partial<Found>({ asset: btc, why: null })] : []),
          }),
        }),
  });
  const times = new Times(plug, false);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times, open: vi.fn() })}>
        {typeof what === 'function' ? what(plug) : what}
      </HouseIs.Provider>,
    ),
  );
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

/** Types into the phone's Search, as a keyboard does, and lets its files and its answer come. */
async function types(words: string, finds = /48,816|Bitcoin|coins rose/) {
  const field = box.querySelector('input')!;
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.dynamicImportSettled();
  });
  await vi.waitFor(() => act(async () => expect(found()).toMatch(finds)));
}
const found = () => box.querySelector('.found')?.textContent ?? '';
const SEARCH = (plug: Plug) => (
  <Dock
    plug={plug}
    open={vi.fn()}
    under={false}
    covered={false}
    here={null}
    room="home"
    visit={vi.fn()}
    box={{ current: box as HTMLDivElement }}
  />
);

// Catches: "Bitcoin is at $48,816, up 1.69% in 24 hours. Price now $48,816" for as long as the phone is offline (#20800). It covers the room's own line.
it.each([
  ['BTC price', 'Bitcoin is at 48,816, up 1.69% in 24 hours', 'Bitcoin was at 48,816, up 1.69% in 24 hours'],
  ['is btc up', 'Bitcoin is up 1.69% in 24 hours', 'Bitcoin was up 1.69% in 24 hours'],
  ['why is btc up', 'Bitcoin is up 1.69% in 24 hours. The', 'Bitcoin was up 1.69% in 24 hours. The'],
  ['which coin rose most', 'Bitcoin rose most in 24 hours', 'Bitcoin rose most in 24 hours'],
  ['how is the market today', '2 of 3 coins rose in 24 hours', '2 of 3 coins rose in 24 hours'],
  ['will btc go up', 'Nobody knows what Bitcoin will do', 'Nobody knows what Bitcoin will do'],
])('the phone’s Search answers "%s" with the time of its price once that is old', async (words, fresh, old) => {
  const page = draw(SEARCH);
  await types(words);
  expect(found()).toContain(fresh);
  expect(found()).not.toContain('Offline');
  const last = NOON + 10 * MIN,
    says = `Offline, prices of ${clockTime(last)}`;
  vi.setSystemTime(last);
  page.set({ is: 'known', value: figures, at: last });
  net(false);
  for (const later of [0, 1, 5, 240]) {
    if (later) {
      vi.setSystemTime(last + later * MIN);
      page.set({ is: 'old', value: figures, at: last });
    }
    expect(found()).toContain(old);
    expect(found()).toContain(says);
    expect(found()).not.toContain('Price now');
  }
  net(true);
  expect(found()).toContain(`Prices of ${clockTime(last)}`);
  page.set({ is: 'known', value: figures, at: Date.now() });
  expect(found()).toContain(fresh);
  expect(found()).not.toContain('rices of');
  page.end();
});

// Catches: the list that "btc" finds shows a price beside each line, over the room's own line.
it('says over the list of what Search found that its prices are old', async () => {
  const page = draw(SEARCH);
  await types('btc');
  expect(note()).toBeNull();
  net(false);
  expect(note()).toBe(`Offline, prices of ${clockTime(NOON)}`);
  net(true);
  expect(note()).toBeNull();
  page.end();
});

// Catches: rows that only share a word with what was typed, and no line that says where it is (walked on the beta, 31 Dec 2026).
it('says over the nearest rows that what was typed is on the desk', async () => {
  const page = draw(SEARCH);
  await types('save layout', /That is on the desk, on a computer\. Here:/);
  await types('btc');
  expect(found()).not.toContain('on the desk');
  page.end();
});

// Catches: a dash for every price of an order that is moved, because its draft names the order and no coin (walked on the beta, 31 Dec 2026).
it('knows the coin and the prices of an order that is moved', () => {
  const page = draw((plug) => {
    const orders = still(known([partial<Order>({ id: 'one', market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '48000' })])),
      of: Plug = {
        ...plug,
        orders,
        preview: () => partial<Preview>({ problems: [], price: '47500', size: '0.01', before: unread, after: unread }),
      };
    return (
      <HouseIs.Provider value={partial<House>({ plug: of })}>
        <DraftSum draft={{ do: 'change order', orderId: 'one', price: '47500' }} />
      </HouseIs.Provider>
    );
  });
  expect(box.textContent).toContain('0.01 BTC');
  expect(box.textContent).toContain('Your price47,500');
  expect(box.textContent).not.toMatch(/Price now|–/);
  page.end();
});

// Catches: "Price now 57.989" with SOL at 60.8: the average of three limit orders under the name of the market's price (#22188).
it('names the average of several limit orders as an estimated fill, never as the price of now', () => {
  const draft: Draft = {
    do: 'ladder',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '600' },
    from: '47000',
    to: '45000',
    count: 3,
    stop: '44000',
    target: 'none',
  };
  const page = draw((plug) => (
    <HouseIs.Provider
      value={partial<House>({
        plug: { ...plug, preview: () => partial<Preview>({ problems: [], price: '45985', size: '0.013', before: unread, after: unread }) },
      })}
    >
      <DraftSum draft={draft} />
    </HouseIs.Provider>
  ));
  expect(box.textContent).toContain('Est. fill45,985');
  expect(box.textContent).not.toContain('Price now');
  // An average of their own limits doesn't age with the market's price.
  net(false);
  expect(box.textContent).toContain('Est. fill45,985');
  page.end();
});

// Catches: nothing about what a trade leaves until INTAFACED may set its stop, though that is asked for right there.
it('says what a trade leaves while one permission is missing, and not while something is wrong with it', () => {
  const draft: Draft = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'quote', amount: '600' },
      kind: 'market',
      stop: '44000',
      target: 'none',
    },
    allow = { field: 'stop', words: 'Allow it first.', weight: 'stops', next: { words: 'Allow', start: async () => {} } } as const,
    wrong = { field: 'size', words: 'Too much.', weight: 'stops' } as const,
    said = (problems: Preview['problems']): string => {
      const page = draw((plug) => (
        <HouseIs.Provider
          value={partial<House>({
            plug: {
              ...plug,
              replayAt: undefined,
              positions: still(known([])),
              dangers: still(known([])),
              account: still(known(partial<Account>({ equity: '10000' }))),
              spend: partial<NonNullable<Plug['spend']>>({
                now: still(known({ now: '500', atShop: null, stillComing: '0', bills: null, parts: [] })),
              }),
              preview: () =>
                partial<Preview>({
                  problems,
                  effect: 'opens',
                  ifStop: '-100',
                  ownAt: { stop: '44000', target: null },
                  before: unread,
                  after: unread,
                }),
            } as Plug,
          })}
        >
          <DraftSum draft={draft} />
        </HouseIs.Provider>
      ));
      const text = box.textContent ?? '';
      page.end();
      return text;
    };
  expect(said([allow])).toContain('Est. loss if stopped out · $100. Est. left in all accounts $10,400.');
  expect(said([allow, wrong])).not.toContain('Est. left in all accounts');
});

it('calls the price of a typed order by its time once it is old', () => {
  const page = draw(<DraftSum draft={partial<Draft>({ do: 'open', market: 'BTC-PERP', side: 'long' }) as Draft} />);
  expect(box.textContent).toContain('Price now');
  net(false);
  expect(box.textContent).not.toContain('Price now');
  expect(box.textContent).toContain(`Offline, prices of ${clockTime(NOON)}`);
  page.end();
});

// Catches: remembered prices 30s, 5m or 23h old shown without age during waking on PhoneCoin, Top, TwoDoors and OrderIs.
it('shows the remembered time calmly on a phone coin page, order form, Buy Bitcoin door and order sheet from the first moment', () => {
  const at30s = NOON - 30_000,
    at5m = NOON - 5 * MIN,
    at23h = NOON - 23 * 60 * MIN;
  const first = partial<First>({ visitor: true, skipped: false, visible: false, copies: false, skip: vi.fn(), back: vi.fn() });
  for (const [at, clock] of [
    [at30s, clockTime(at30s)],
    [at5m, clockTime(at5m)],
    [at23h, `29 Dec, ${clockTime(at23h)}`],
  ] as const) {
    const remembered: Known<Quote> = { is: 'old', value: figures, at };
    const coin = draw(<PhoneCoin id="BTC" at={0} />, remembered);
    expect(note()).toBe(`Prices of ${clock}`);
    expect(box.querySelector('.c-aged')!.classList.contains('warn')).toBe(!isWaking());
    coin.end();

    const form = draw(<Top face={null} name="Long BTC" sub="" market="BTC-PERP" />, remembered);
    expect(note()).toBe(`Prices of ${clock}`);
    expect(box.querySelector('.c-aged')!.classList.contains('warn')).toBe(!isWaking());
    form.end();

    const doors = draw(<TwoDoors phone first={first} go={vi.fn()} />, remembered);
    expect(box.querySelector('.ft-door-do small')?.textContent).toContain(`at ${clock}`);
    doors.set({ is: 'known', value: figures, at: NOON });
    expect(box.querySelector('.ft-door-do small')?.textContent).not.toContain('at ');
    doors.end();

    const order = draw((plug) => {
      const orders = still(
        known([partial<Order>({ id: 'o1', market: 'BTC-PERP', side: 'buy', kind: 'limit', price: '47000', size: '0.1', filled: '0' })]),
      );
      return (
        <HouseIs.Provider value={partial<House>({ plug: { ...plug, orders }, open: vi.fn() })}>
          <OrderIs id="o1" />
        </HouseIs.Provider>
      );
    }, remembered);
    expect(note()).toBe(`Prices of ${clock}`);
    order.end();
  }
});
