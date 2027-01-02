// @vitest-environment happy-dom
/** The desk stands on what it knew at the last visit until the newest is read. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act, Activity, Profiler, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../../../live/cell';
import type { Account, Candle, Known, Live, Market, Order, Plug, Position, Preview, Quote, Who } from '../../../plug';
import type { Rules } from '../../../plug/rest';
import { DeskEntrance, Engine, Shell, useDisplay } from '../core';
import { FirstSteps } from '../FirstTrade';
import { TicketLink } from '../Link';
import { Ledger } from './Ledger';
import { Wallet, Watch } from './Markets';

// The line above a list belongs to the desk's boxes, which don't stand here.
vi.mock('../after', async (real) => ({ ...(await real<object>()), AfterLine: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(now: Known<T>): Live<T> => ({ read: () => now, watch: () => () => {} });
const known = <T,>(value: T): Live<T> => live({ is: 'known', value, at: 0 });
const account = (sum: string) =>
  partial<Account>({ equity: sum, free: sum, inTrading: sum, marginUsed: '0', openProfit: '0', withdrawable: sum });
// Always earlier today: five minutes ago was yesterday shortly after midnight, and a time of yesterday is told with its date.
const AT = new Date().setHours(0, 0, 0, 0);
const btc = partial<Position>({
  market: 'BTC-PERP',
  side: 'long',
  size: '0.03',
  leverage: '1',
  entry: '49734',
  mark: '49876',
  value: '1496.28',
  profit: '4.26',
  share: '0.0028',
});

const bid = partial<Order>({
  id: 'TEST-1',
  market: 'BTC-PERP',
  side: 'buy',
  kind: 'limit',
  size: '0.02',
  filled: '0',
  price: '48000',
  trigger: null,
  closesOnly: false,
  at: AT,
});

let root: Root;
interface Now {
  account: Known<Account>;
  positions: Known<readonly Position[]>;
  orders: Known<readonly Order[]>;
}
const all = (one: { is: 'loading' } | { is: 'unknown'; why: string }): Now => ({ account: one, positions: one, orders: one });
const draw = async (now: Now, was = { positions: [btc], orders: [bid] }, mode: Plug['mode'] = 'test', total = account('9000')) => {
  const plug = partial<Plug>({
    mode,
    who: known({ as: 'person', name: 'TEST', blocked: null }),
    markets: known([]),
    account: live(now.account),
    positions: live(now.positions),
    orders: live(now.orders),
    worth: () => known([]),
    change: () => live({ is: 'loading' }),
    seen: partial<NonNullable<Plug['seen']>>({
      account: live({ is: 'old', value: total, at: AT }),
      positions: live({ is: 'old', value: was.positions, at: AT }),
      orders: live({ is: 'old', value: was.orders, at: AT }),
    }),
  });
  const shell = { popup: () => {}, go: () => {}, market: 'ETH-PERP' } as never;
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Wallet />
          <Ledger type="Positions" />
          <Ledger type="Open orders" />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const [wallet, positions, orders] = [...document.querySelectorAll('section')].map((one) => one.textContent!);
  return { wallet: wallet!, positions: positions!, orders: orders! };
};
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

const LOST = { is: 'unknown', why: 'The service could not be reached. Try again.' } as const;
const THEN = /As of \d{2}:\d{2}/;

// Catches: "Loading…" in the place of a balance and of open positions that were known a moment before the reload (25 Dec 2026), and a total of
// then beside positions and orders of which nothing is told (#18525).
test.each([{ is: 'loading' } as const, LOST])(
  'the last total, positions and orders all stand with their time, while the newest are $is',
  async (is) => {
    const { wallet, positions, orders } = await draw(all(is));
    expect(wallet).toMatch(/\$9,000\.00As of \d{2}:\d{2}/);
    expect(positions).toMatch(THEN);
    expect(positions).toContain('▲ Long 1×0.03 BTC$1,496.28');
    expect(orders).toMatch(THEN);
    expect(orders).toContain('▲ BuyLimit48,000');
    // Nothing on a row of then closes, moves or cancels anything: it only leads to its market.
    expect(document.querySelectorAll('[data-last]')).toHaveLength(2);
    expect([...document.querySelectorAll('[data-last] :is(button, input)')].map((one) => one.textContent)).toEqual(['BTC▲ Long 1×', 'BTC']);
    expect(document.body.textContent).not.toMatch(/Close all|Cancel/);
  },
);
// Catches: a sum of the last visit that somebody takes for what they can use now.
test('what can be used for a new trade is never a figure of then', async () => {
  expect((await draw(all({ is: 'loading' }))).wallet).toMatch(/AvailableReading…Margin usedReading…/);
  const { wallet } = await draw(all(LOST));
  expect(wallet).toMatch(/AvailableCan’t be readMargin usedCan’t be read/);
  expect(wallet.match(/9,000/g)).toHaveLength(1);
});
// Catches: "$0.00, as of 12:13" for a trading account nobody has read, while the total over all their wallets is known (#23388).
test('a known total says nothing of a trading account that was never connected', async () => {
  const total = { ...account('9000'), equity: null, inTrading: null, free: null, everything: '10199', here: '149' };
  const { wallet } = await draw(all(LOST), undefined, undefined, total);
  expect(wallet).not.toMatch(/\$|As of/);
  expect(wallet).toContain('This can’t be read right now.');
});
// Catches: an account that can't be read and looks like an empty one.
test('nothing open at the last visit is told as what it was then', async () => {
  const { positions, orders } = await draw(all(LOST), { positions: [], orders: [] });
  expect(positions).toMatch(/As of \d{2}:\d{2}No positions then\. This can’t be read right now\./);
  expect(orders).toMatch(/No open orders then\. This can’t be read right now\./);
});
test('the newest takes their place, also when nothing is open any more', async () => {
  const at = Date.now();
  const { wallet, positions, orders } = await draw({
    account: { is: 'known', value: account('8000'), at },
    positions: { is: 'known', value: [], at },
    orders: { is: 'known', value: [], at },
  });
  expect(wallet).toContain('$8,000.00');
  expect(wallet + positions + orders).not.toMatch(/9,000|1,496|48,000|As of/);
  expect(document.querySelector('[data-last]')).toBeNull();
});
// Catches: one's own balance on the account of somebody else.
test('a public account never shows one’s own last figures', async () => {
  const { wallet, positions, orders } = await draw(all({ is: 'loading' }), undefined, 'watching');
  expect(wallet + positions + orders).not.toMatch(/9,000|1,496|48,000/);
});

// A return from Home flashed the last balance as current or pushed rows down by the height of the age label.
test('a visit waits for a fresh balance once and labels a late one, even on a retained desk', async () => {
  vi.useFakeTimers();
  const show = (is: 'old' | 'known', mode: 'visible' | 'hidden' = 'visible') => {
    const plug = partial<Plug>({
      mode: 'test',
      who: known({ as: 'person', name: 'TEST', blocked: null }),
      markets: known([]),
      account: live({ is, value: account(is === 'old' ? '9000' : '9100'), at: AT }),
      worth: () => known([]),
      change: () => live({ is: 'loading' }),
    });
    return act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ popup: () => {} } as never}>
            <Activity mode={mode}>
              <DeskEntrance>
                <Wallet />
              </DeskEntrance>
            </Activity>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  };
  try {
    await show('old');
    await act(async () => {
      vi.advanceTimersByTime(1999);
    });
    expect(document.body.textContent).not.toMatch(/9,000|old|Loading/);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(document.body.textContent).toMatch(/old.*9,000/);
    await show('old', 'hidden');
    await show('old');
    expect(document.body.textContent).not.toMatch(/9,000|old|Loading/);
    await show('known');
    expect(document.body.textContent).toContain('9,100');
    await show('old');
    expect(document.body.textContent).toMatch(/old.*9,000/);
  } finally {
    vi.useRealTimers();
  }
});

// Catches: every way back into the desk drew each box a second time in the press, and once more two seconds later, though nothing in them had changed.
test('a box with its answer is not drawn again because a visit begins or ends', async () => {
  vi.useFakeTimers();
  let drawn = 0;
  const Box = () => {
    drawn++;
    return <>{useDisplay({ is: 'known', value: '9000', at: AT } as const).is}</>;
  };
  const box = <Box />,
    show = (mode: 'visible' | 'hidden') =>
      act(async () =>
        root.render(
          <Activity mode={mode}>
            <DeskEntrance>{box}</DeskEntrance>
          </Activity>,
        ),
      ),
    late = () => act(async () => void vi.advanceTimersByTime(2000));
  try {
    await show('visible');
    await late();
    await show('hidden');
    await show('visible');
    await late();
    expect(drawn).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

// Catches: whoever has nothing open saw "Opening…" in the table each time the desk came, for up to a third of a second (27 Dec 2026).
test('an empty table has its first steps in hand before anybody sees the desk', async () => {
  const at = Date.now(),
    none = { is: 'known', value: [], at } as const,
    frames: string[] = [],
    First = () => {
      useLayoutEffect(() => void frames.push(document.querySelector('section')!.textContent!), []);
      return null;
    },
    plug = partial<Plug>({
      mode: 'test',
      who: known({ as: 'person', name: 'TEST', blocked: null }),
      watchlist: Object.assign(known(['ETH-PERP']), { set: vi.fn() }),
      lately: known({}),
      markets: known([partial<Market>({ id: 'ETH-PERP', base: 'ETH', kind: 'perp', open: true, group: 'crypto', priceStep: () => '1' })]),
      quotes: known({}),
      quote: () => known(partial<Quote>({ mark: '10', change24h: '0' })),
      candles: () => ({ ...known([]), older: async () => false }),
      account: known(account('0')),
      positions: live<readonly Position[]>(none),
      orders: live<readonly Order[]>(none),
    }),
    show = (mode: 'visible' | 'hidden') =>
      act(async () =>
        root.render(
          <Engine.Provider value={plug}>
            <Shell.Provider value={{ popup: () => {}, go: () => {}, market: 'ETH-PERP' } as never}>
              <Activity mode={mode}>
                <TicketLink>
                  <Ledger type="Positions" />
                </TicketLink>
                <First />
              </Activity>
            </Shell.Provider>
          </Engine.Provider>,
        ),
      );
  await show('hidden');
  expect(frames).toEqual([]);
  await show('visible');
  expect(frames).toHaveLength(1);
  expect(frames[0]).toContain('Add money');
  expect(frames[0]).not.toContain('Opening…');
});

// Catches: small market lists starving order reviews with one history request per row (#17238, #17280, #18398).
// Reading cached points is free. It is the subscriptions made by the mounted list that start work.
test.each(['Watchlist', 'First steps'])('%s opens markets through a stalled batch and asks only for missing histories in turns', (room) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500);
  const go = vi.fn(),
    ids = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'XRP-PERP', 'AVAX-PERP'],
    markets = ids.map((id) =>
      partial<Market>({ id, base: id.split('-')[0]!, kind: 'perp', open: true, group: 'crypto', priceStep: () => '1' }),
    ),
    quote = known(partial<Quote>({ mark: '10', change24h: '0' })),
    points = [1, 2].map((t) => ({ t, o: 10, h: 10, l: 10, c: 10, v: 1 })),
    all = Object.fromEntries(ids.map((id) => [id, points])),
    lately = cell<Readonly<Record<string, readonly Candle[]>>>(),
    watching = new Set<{ id: string }>(),
    active = () => new Set([...watching].map((x) => x.id)),
    plug = partial<Plug>({
      mode: 'watching',
      watchlist: Object.assign(known(ids), { set: vi.fn() }),
      account: known(account('0')),
      positions: known([]),
      markets: known(markets),
      quotes: known({}),
      quote: () => quote,
      candles: (id) => ({
        ...known(points),
        older: async () => false,
        watch() {
          const row = { id };
          watching.add(row);
          return () => void watching.delete(row);
        },
      }),
    });
  const draw = (batch: boolean) =>
    act(() =>
      root.render(
        <Engine.Provider value={batch ? { ...plug, lately } : plug}>
          <Shell.Provider value={{ market: 'BTC-PERP', go } as never}>
            <TicketLink>{room === 'Watchlist' ? <Watch /> : <FirstSteps orders={false} />}</TicketLink>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  const read = (value: typeof all) => act(() => lately.set({ is: 'known', at: 1, value }));
  try {
    draw(true);
    expect(watching.size).toBe(0);
    act(() => lately.set(LOST));
    act(() => [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith('ETH'))!.click());
    expect(go).toHaveBeenCalledWith('desk', 'ETH-PERP');
    expect(watching.size).toBe(0);
    read(all);
    expect(watching.size).toBe(0);

    const filtered = { ...all };
    delete filtered['ETH-PERP'];
    read(filtered);
    expect(active().has('ETH-PERP')).toBe(true);
    expect(active().has('SOL-PERP')).toBe(false);
    read(all);
    expect(watching.size).toBe(0);

    // A service that keeps no lines returns an empty record. Another source may omit the batch altogether.
    if (room === 'First steps') read({});
    else draw(false);
    expect(active().size).toBeLessThan(ids.length);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(active()).toEqual(new Set(ids));
    act(() => root.render(null));
    expect(watching.size).toBe(0);
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

// Catches: the prices came a moment after the markets, and half the watchlist stood empty until the markets were read again (27 Dec 2026).
test('the busiest markets fill the watchlist as soon as the prices are there', async () => {
  const markets = ['BTC-PERP', 'HYPE-PERP', 'ZEC-PERP'].map((id) =>
      partial<Market>({ id, base: id.split('-')[0]!, kind: 'perp', open: true, group: 'crypto', priceStep: () => '1' }),
    ),
    quotes = cell<Readonly<Record<string, Quote>>>(),
    plug = partial<Plug>({
      mode: 'watching',
      watchlist: Object.assign(known(['BTC-PERP']), { set: vi.fn() }),
      markets: known(markets),
      quotes,
      quote: () => known(partial<Quote>({ mark: '10', change24h: '0' })),
      candles: () => ({ ...known([]), older: async () => false }),
      lately: known({}),
    }),
    names = () => [...document.querySelectorAll('.watch button')].map((one) => one.textContent!.match(/BTC|HYPE|ZEC/)?.[0]).filter(Boolean);
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: 'BTC-PERP', go: () => {} } as never}>
          <Watch />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  expect(names()).toEqual(['BTC']);
  const traded = (volume24h: string) => partial<Quote>({ mark: '10', volume24h });
  await act(async () =>
    quotes.set({ is: 'known', at: 1, value: { 'BTC-PERP': traded('9'), 'HYPE-PERP': traded('2'), 'ZEC-PERP': traded('5') } }),
  );
  expect(names()).toEqual(['BTC', 'ZEC', 'HYPE']);
});

// Catches: a watchlist that skips repeated prices also skipping the word that they are old, or that they are back (intafaced#20184).
test('a repeated price draws nothing, and one that goes old or comes back is told at once', async () => {
  const market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', kind: 'perp', open: true, group: 'crypto', priceStep: () => '1' }),
    quote = cell<Quote>(),
    same = partial<Quote>({ mark: '10', change24h: '0.01' }),
    plug = partial<Plug>({
      mode: 'watching',
      watchlist: Object.assign(known([market.id]), { set: vi.fn() }),
      markets: known([market]),
      quotes: known({}),
      quote: () => quote,
      candles: () => ({ ...known([]), older: async () => false }),
      lately: known({}),
    }),
    drawn = vi.fn(),
    say = (now: Known<Quote>) => act(async () => quote.set(now)),
    row = () => document.querySelector('.watch button.watchrow')!,
    old = () => row().querySelector('.past') !== null;
  await say({ is: 'known', value: same, at: 1 });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: market.id, go: () => {} } as never}>
          <Profiler id="watch" onRender={drawn}>
            <Watch />
          </Profiler>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  expect(old()).toBe(false);
  drawn.mockClear();
  for (const at of [2, 3, 4]) await say({ is: 'known', value: same, at });
  expect(drawn).not.toHaveBeenCalled();
  await say({ is: 'old', value: same, at: 4 });
  expect(old()).toBe(true);
  await say({ is: 'known', value: same, at: 5 });
  expect(old()).toBe(false);
  await say({ is: 'known', value: { ...same, mark: '12' }, at: 6 });
  expect(row().textContent).toContain('12');
});

// Catches: a change to a personal limit leaving Try enabled until the ticket or the market moves.
test('What fits reacts to a pause and recovery with a quiet ticket and quote', async () => {
  const market = partial<Market>({
      id: 'BTC-PERP',
      base: 'BTC',
      kind: 'perp',
      open: true,
      minValue: '1',
      sizeStep: '0.01',
      priceStep: () => '1',
    }),
    quote = known(partial<Quote>({ mark: '100' })),
    previewChanges = cell<number>(),
    rules = cell<Rules>();
  let paused = false;
  const plug = partial<Plug>({
    mode: 'test',
    account: known(account('1000')),
    watchlist: Object.assign(known([market.id]), { set: vi.fn() }),
    markets: known([market]),
    quotes: known({}),
    quote: () => quote,
    previewChanges,
    rest: partial<NonNullable<Plug['rest']>>({ rules }),
    preview: () =>
      partial<Preview>({
        size: '1',
        value: '100',
        margin: '42',
        liquidation: { before: null, after: '50' },
        ifStop: '-2',
        problems: paused ? [{ weight: 'stops', field: 'account', words: 'On pause' }] : [],
      }),
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: market.id } as never}>
          <TicketLink>
            <FirstSteps orders={false} />
          </TicketLink>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const disabled = () => document.querySelector<HTMLButtonElement>('.fits tbody button')!.disabled;
  expect(disabled()).toBe(false);
  for (const at of [1, 2]) {
    paused = true;
    await act(async () => previewChanges.set({ is: 'known', at, value: at }));
    expect(disabled()).toBe(true);
    paused = false;
    await act(async () => rules.set({ is: 'known', at, value: partial<Rules>({}) }));
    expect(disabled()).toBe(false);
  }
});

// Catches: example rows that sit still on a market switch keeping the size of money that is gone, a limit that was since set, or the ticket of before (intafaced#20184).
test('What fits keeps its examples on a market switch, and every one hears of money, limits and the ticket of now', async () => {
  const markets = ['BTC', 'ETH', 'SOL'].map((base) =>
      partial<Market>({ id: base + '-PERP', base, kind: 'perp', open: true, minValue: '1', sizeStep: '0.01', priceStep: () => '1' }),
    ),
    quotes = new Map(markets.map(({ id }) => [id, cell<Quote>({ is: 'known', value: partial<Quote>({ mark: '100' }), at: 1 })])),
    funds = cell<Account>({ is: 'known', value: account('1000'), at: 1 }),
    changes = cell<number>(),
    who = cell<Who>({ is: 'known', value: { as: 'person', name: 'TEST', blocked: null }, at: 0 }),
    preview = vi.fn<Plug['preview']>(() =>
      partial<Preview>({ size: '1', value: '100', margin: '42', liquidation: { before: null, after: '50' }, ifStop: '-2', problems: [] }),
    ),
    plug = partial<Plug>({
      mode: 'test',
      who,
      account: funds,
      markets: known(markets),
      watchlist: Object.assign(known(markets.map(({ id }) => id)), { set: vi.fn() }),
      quotes: known({}),
      quote: (id) => quotes.get(id)!,
      previewChanges: changes,
      preview,
    }),
    [before, now] = [vi.fn(), vi.fn()],
    asked = () => preview.mock.calls.splice(0).length,
    sol = () => document.querySelector<HTMLButtonElement>('.fits button[aria-label^="Try SOL"]')!;
  const select = (market: string, prepare: typeof now) =>
    act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ market, prepare } as never}>
            <TicketLink>
              <FirstSteps orders={false} />
            </TicketLink>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  await select('BTC-PERP', before);
  asked();
  await select('ETH-PERP', now);
  expect(document.querySelector('.fits tr.selected b')!.textContent).toBe('ETH');
  // the row that was marked and the one that is now
  expect(asked()).toBe(2);
  await act(async () => changes.set({ is: 'known', value: 1, at: 2 }));
  expect(asked()).toBe(markets.length);
  await act(async () => who.set({ is: 'known', value: { as: 'person', name: 'TEST', blocked: 'Permission needed' }, at: 3 }));
  expect(asked()).toBe(markets.length);
  await act(async () => quotes.get('SOL-PERP')!.set({ is: 'old', value: partial<Quote>({ mark: '100' }), at: 4 }));
  expect(sol().disabled).toBe(true);
  await act(async () => quotes.get('SOL-PERP')!.set({ is: 'known', value: partial<Quote>({ mark: '200' }), at: 5 }));
  await act(async () => funds.set({ is: 'known', value: account('100'), at: 6 }));
  await act(async () => sol().click());
  expect(before).not.toHaveBeenCalled();
  expect(now).toHaveBeenLastCalledWith(
    expect.objectContaining({ market: 'SOL-PERP', example: expect.objectContaining({ amount: '99', stop: '196' }) }),
  );
});
