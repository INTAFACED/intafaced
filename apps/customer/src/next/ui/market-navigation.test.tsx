// @vitest-environment happy-dom
/** Which market a person actually opens when the coin and its future share a name. TEST markets. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { cell } from '../live/cell.ts';
import { openVeil } from '../base/veil.ts';
import type { Account, Known, Market, Order, Plug, Position, Quote, Who } from '../plug.ts';
import type { Asset } from '../plug/markets.ts';
import type { Money, Move } from '../plug/money.ts';
import type { Me } from '../plug/person.ts';
import type { Agent, Rules } from '../plug/rest.ts';
import type { SafeMoneyStatus } from '../plug/safe-money.ts';
import type { Leaving } from '../plug/waits.ts';
import { useMarks } from './columns/coin.tsx';
import { soon } from './columns/home.tsx';
import { HouseIs, type House } from './columns/kit.tsx';
import { Line } from './sheet/moment.ts';
import { useMeant } from './desk/asked.ts';
import { Engine } from './desk/core.tsx';
import { Found, Palette, useCommand } from './glass/palette.tsx';
import { Dock, findsHere } from './phone/dock.tsx';
import { Buy } from './glass/stage-lists.tsx';
import { Opens } from './phone/opens.ts';
import { MarketsList } from './phone/room-markets.tsx';

vi.mock('./phone/lens.tsx', () => ({ Lens: () => null }));
/** What waits for the next picture. The phone answers a letter right after the picture in which it stands: phone/dock.test.tsx has the time between. */
const afterPicture = vi.hoisted(() => [] as (() => void)[]);
vi.mock('../base/free.ts', async (real) => ({
  ...(await real<typeof import('../base/free.ts')>()),
  afterNextPicture: (go: () => void) => void afterPicture.push(go),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The phone's search comes after its dock. How the two wait for each other: phone/dock.test.tsx.
beforeAll(findsHere);
// What the line finds comes a moment after the page. Here it is there already; before that is `glass/palette.test.tsx`.
beforeAll(() => Found.prefetch());

const partial = <T,>(fields: Partial<T>) => fields as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: 1, value });
const market = (base: string, kind: Market['kind'] = 'perp') =>
  partial<Market>({
    id: base + (kind === 'perp' ? '-PERP' : '-USDC'),
    base,
    name: base,
    kind,
    open: true,
    group: 'crypto',
    quote: 'USDC',
    priceStep: () => '1',
    sizeStep: '0.00001',
  });
const btc = market('BTC'),
  spot = market('BTC', 'spot'),
  other = market('BTCX');

let box: HTMLDivElement, root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const bitcoin: Asset = {
  id: 'BTC',
  symbol: 'BTC',
  name: 'Bitcoin',
  group: 'crypto',
  main: btc.id,
  markets: [btc.id, spot.id],
  own: spot.id,
  future: btc.id,
  about: null,
};
function buyPicker(desktop = false) {
  const assets = cell<readonly Asset[]>(),
    quotes = cell<Readonly<Record<string, Quote>>>(),
    saved = cell<readonly string[]>(),
    open = vi.fn(),
    plug = partial<Plug>({
      markets: cell(known([btc, spot, other])),
      account: cell<Account>(),
      daily: partial<NonNullable<Plug['daily']>>({ assets }),
      watchlist: { ...saved, set: () => {} },
      quotes,
    });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open })}>
        <Opens.Provider value={open}>{desktop ? <Buy /> : <MarketsList buy at={2} />}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  const tap = (label: string) => act(() => [...box.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!.click());
  return { assets, quotes, saved, open, tap };
}

// Catches: a missing market list is mistaken for a failed search (#17392). Searching after the list loads hides the race.
test('a desktop Buy search waits for the coins and only a deliberate Enter opens the match', () => {
  const { assets, open } = buyPicker(true),
    field = box.querySelector('input')!,
    enter = (init: KeyboardEventInit = {}) =>
      act(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init }));
      });
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'btc');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(box.textContent).toMatch(/reading/i);
  act(() => assets.set({ is: 'unknown', why: 'unavailable' }));
  expect(box.textContent).toMatch(/can.t be read/i);
  act(() => assets.set(known([])));
  expect(box.textContent).toMatch(/no coin/i);
  enter();
  act(() => assets.set(known([bitcoin])));
  enter({ repeat: true });
  enter({ isComposing: true });
  expect(open).not.toHaveBeenCalled();
  enter();
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![3]).toEqual({ k: 'swap', id: 'BTC', way: 'buy' });
});

const coin = (symbol: string, name: string): Asset => ({
  ...bitcoin,
  id: symbol,
  symbol,
  name,
  main: symbol + '-PERP',
  own: symbol + '-USDC',
  markets: [symbol + '-PERP', symbol + '-USDC'],
});
test('an exact symbol wins over an earlier name match in Buy', () => {
  const { assets, open } = buyPicker(true);
  act(() => assets.set(known([coin('DOT', 'Polkadot'), coin('POL', 'Polygon')])));
  const field = box.querySelector('input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'pol');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(open.mock.calls[0]![3]).toEqual({ k: 'swap', id: 'POL', way: 'buy' });
});
test('a late change in a third coin cannot reorder two coins under a finger', () => {
  const { assets, quotes, tap } = buyPicker();
  const quote = (change24h: string) => partial<Quote>({ mark: '1', change24h });
  const prices = (a: string, b: string, c: string) =>
    act(() => quotes.set(known({ 'BTC-USDC': quote(a), 'ETH-USDC': quote(b), 'SOL-USDC': quote(c) })));
  act(() => assets.set(known([bitcoin, coin('ETH', 'Ethereum'), coin('SOL', 'Solana')])));
  prices('0.01', '0.02', '-0.03');
  tap('Up');
  expect(box.textContent).toMatch(/Ethereum.*Bitcoin/);
  prices('0.05', '0.01', '0');
  expect(box.textContent).toMatch(/Ethereum.*Bitcoin/);
  expect(box.textContent).not.toContain('Solana');
});

// Catches: the Buy picker calling a list empty before it answers (#17373) or offering a future as a coin (#17711).
// A saved symbol can point at either market, or both.
test('the phone waits for the saved list and offers only the distinct coins someone can buy', () => {
  const { assets, saved, tap, open } = buyPicker();
  act(() =>
    assets.set(
      known([bitcoin, { ...bitcoin, id: 'BTCX', symbol: 'BTCX', name: 'Future only', main: other.id, markets: [other.id], own: null }]),
    ),
  );
  tap('Your list');
  expect(box.textContent).toMatch(/reading/i);
  act(() => saved.set({ is: 'old', value: [], at: 1 }));
  expect(box.textContent).toMatch(/checking/i);
  act(() => saved.set(known([])));
  expect(box.textContent).toMatch(/list is empty/i);
  act(() => saved.set(known([other.id])));
  expect(box.textContent).not.toMatch(/list is empty|Future only/i);
  act(() => saved.set(known([btc.id, spot.id, other.id])));
  expect([...box.querySelectorAll('button')].filter((b) => b.textContent?.includes('Bitcoin'))).toHaveLength(1);
  tap('Bitcoin');
  expect(open).toHaveBeenCalledWith({ k: 'swap', id: 'BTC', way: 'buy' }, 2);
});

// Catches: a rising future putting a falling coin under Up (#17711). A single market per symbol hides both the disagreement and the late quote.
test.each([
  ['Up', '0.04', '-0.03'],
  ['Down', '-0.03', '0.04'],
])('Buy → %s follows the displayed spot change as it arrives and crosses zero', (tab, inside, outside) => {
  const { assets, quotes, tap, open } = buyPicker(),
    quote = (change24h: string) => partial<Quote>({ mark: '100', change24h }),
    send = (change: string) => act(() => quotes.set(known({ [btc.id]: quote(outside), [spot.id]: quote(change) })));
  act(() => assets.set(known([bitcoin])));
  tap(tab);
  expect(box.textContent).toMatch(/reading/i);
  act(() => quotes.set(known({ [btc.id]: quote(inside) })));
  expect(box.textContent).not.toMatch(/Bitcoin|None of these/);
  send(outside);
  expect(box.textContent).toMatch(/None of these/);
  send(inside);
  tap('Bitcoin');
  expect(open).toHaveBeenCalledWith({ k: 'swap', id: 'BTC', way: 'buy' }, 2);
  send('0');
  expect(box.textContent).not.toContain('Bitcoin');
});

// Catches: opening the default market for a link to another one (#17465, #17478). All the ids are legal, and a full price list hides the race.
test('the desk opens a plain symbol before quotes, but waits for names before declaring a link unknown', () => {
  const markets = cell<readonly Market[]>(),
    assets = cell<readonly Asset[]>(),
    plug = partial<Plug>({
      markets,
      daily: partial<NonNullable<Plug['daily']>>({ assets }),
      quotes: cell<Readonly<Record<string, Quote>>>(),
    });
  function Link({ name }: { name: string }) {
    const result = useMeant(name);
    return <output>{result ? [result.market, String(result.known)].join(' ') : ''}</output>;
  }
  const visit = (name: string) =>
    act(() =>
      root.render(
        <Engine.Provider value={plug}>
          <Link name={name} />
        </Engine.Provider>,
      ),
    );
  visit('btcx');
  expect(box.textContent).toBe('');
  act(() => markets.set(known([btc, { ...other, id: 'xyz:BTCX-PERP' }, other, spot])));
  expect(box.textContent).toBe('BTCX-PERP true');
  visit('btc-usdc');
  expect(box.textContent).toBe('BTC-USDC true');
  visit('Bitcoin');
  act(() => assets.set({ is: 'old', value: [], at: 0 }));
  expect(box.textContent).toBe('');
  act(() => assets.set(known([partial<Asset>({ id: 'BTC', name: 'Bitcoin', main: spot.id, markets: [spot.id, btc.id] })])));
  expect(box.textContent).toBe('BTC-PERP true');
  visit('absent');
  expect(box.textContent).toBe('BTC-PERP false');
});

function search(desktop = false, chart = false, restored: string | null = null, more: Partial<Plug> = {}) {
  const empty = cell(known([])),
    orders = cell<readonly Order[]>(known([])),
    who = cell<Who>(known({ as: 'person' as const, name: null, blocked: null })),
    open = vi.fn(),
    plug = partial<Plug>({
      mode: 'test',
      markets: cell(known([btc, spot, other, market('GLINT', 'spot')])),
      positions: empty,
      holdings: empty,
      holds: empty,
      dangers: empty,
      orders,
      watchlist: { ...cell(known([btc.id, spot.id])), set: () => {} },
      who,
      quotes: cell(known({})),
      quote: () => cell<Quote>(),
      book: () => cell(known({ bids: [], asks: [] })),
      account: cell<Account>(),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      ...more,
    });
  const asset = partial<Asset>({ id: btc.base, markets: [btc.id] });
  function Chart() {
    const marks = useMarks(asset);
    return <output>{marks.map((m) => m.word).join()}</output>;
  }
  function Desktop() {
    const cmd = useCommand({ plug, go: open, room: () => {}, here: () => null });
    return <Palette plug={plug} go={open} cmd={cmd} home reviewing={false} />;
  }
  const show = (here: string | null) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times: partial<NonNullable<House['times']>>({ line: new Line() }) })}>
          {chart ? <Chart /> : null}
          {desktop ? (
            <Desktop />
          ) : (
            <Dock plug={plug} open={open} under={false} covered={!!here} here={here} room="home" visit={() => {}} box={{ current: box }} />
          )}
        </HouseIs.Provider>,
      ),
    );
  if (restored) show(restored);
  show(null);
  const field = box.querySelector<HTMLInputElement>('[role=combobox]')!;
  const type = (value: string) => {
      act(() => {
        field.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => afterPicture.splice(0).forEach((go) => go()));
    },
    key = (key: string, options?: KeyboardEventInit) =>
      act(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
      });
  if (!desktop) type('bt');
  return { field, open, type, key, orders, plug, who };
}

// Catches: reversed arrows (#17738), or Enter landing on a hidden second BTC (#18098). Only the phone folds spot and futures into one choice.
test('Up chooses the next distinct coin above the field and Enter opens what the keyboard selected', () => {
  const { field, open, key } = search(),
    options = box.querySelectorAll('[role=option]'),
    selected = () => document.getElementById(field.getAttribute('aria-activedescendant')!);
  expect(selected()).toBe(options[0]);
  key('ArrowUp');
  expect(selected()).toBe(options[1]);
  expect(selected()?.getAttribute('aria-selected')).toBe('true');
  key('ArrowDown');
  expect(selected()).toBe(options[0]);
  key('ArrowUp');
  expect(open).not.toHaveBeenCalled();
  key('Enter');
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0]![0]).toEqual({ k: 'coin', id: 'BTCX' });
  expect(field.value).toBe('');
});

// Catches: the desk shortcut remembering a trade restored by a deep link after its sheet was closed (#18098).
test('the phone desk shortcut from Home opens the same coin after dismissing a restored market as on a fresh visit', () => {
  const { open, type, key } = search(false, false, other.id);
  type('desk');
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'coin', id: btc.base });
});

// Catches: "Show safe money" opening the sheet that says where the money lies, which has no safe money on it (#19106).
test('a No about safe money leads to the Money room on the phone', () => {
  const status = partial<SafeMoneyStatus>({ target: '8000', outsideSafe: '0', shortfall: '8000', inTransitToSafe: '0', moveOffer: null });
  const { open, type, key } = search(false, false, null, {
    dangers: cell(known([])),
    safeMoney: partial<NonNullable<Plug['safeMoney']>>({ status: cell(known(status)) }),
    walkAway: cell(known(partial<Leaving>({ walk: { is: 'go', words: 'You can go', line: '', fix: null } }))),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: cell(known(null)) }),
  });
  type('Am I safe?');
  expect(box.textContent).toContain('Show safe money');
  key('Enter');
  expect(open.mock.calls.map(([page]) => page)).toEqual([{ k: 'money' }]);
});

// Catches: dismissing search at pointerdown so the same tap reached a control behind it (#17364). A synthetic click skips the dangerous interval.
test('a tap outside search keeps its target until release and opens nothing', () => {
  const { field, open } = search(),
    veil = box.querySelector<HTMLElement>('.found-veil')!,
    down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });
  act(() => {
    veil.dispatchEvent(down);
  });
  expect(down.defaultPrevented).toBe(true);
  expect(field.value).toBe('bt');
  act(() => veil.click());
  expect(field.value).toBe('');
  expect(open).not.toHaveBeenCalled();
});

// Catches: choosing a character with the keyboard changes markets or closes search on the phone.
test('composing and repeated Enter leave the phone search in place until a distinct press', () => {
  const { field, open, key } = search(),
    first = field.getAttribute('aria-activedescendant');
  expect(first).toBeTruthy();
  for (const k of ['ArrowUp', 'Enter'])
    for (const legacy of [false, true]) {
      const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, isComposing: !legacy });
      if (legacy) Object.defineProperty(event, 'keyCode', { value: 229 });
      act(() => {
        field.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(field.getAttribute('aria-activedescendant')).toBe(first);
    }
  key('ArrowUp');
  key('Enter', { repeat: true });
  expect(open).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('bt');
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'coin', id: 'BTCX' });
});

// Catches: account search going to the balance instead (#17731). Only the mounted search picks between an answer and a page.
test('clearing a coin keeps the keyboard and the next exact account search goes to the account', () => {
  const { field, open, key, type } = search();
  key('ArrowUp');
  act(() => box.querySelector<HTMLButtonElement>('button[aria-label="Clear"]')!.click());
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('');
  expect(field.hasAttribute('aria-activedescendant')).toBe(false);
  type('Your account');
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'account' });
});

// Catches: the desktop cursor moving without telling a screen reader which result Enter will open (#17720).
test('search keeps focus in the field and announces the coin Enter will open', () => {
  const { field, type, key, open } = search(true);
  type('bt');
  const list = document.getElementById(field.getAttribute('aria-controls')!)!,
    active = () => document.getElementById(field.getAttribute('aria-activedescendant')!);
  expect(list.getAttribute('role')).toBe('listbox');
  const first = active();
  key('ArrowDown');
  expect(document.activeElement).toBe(field);
  expect(active()).not.toBe(first);
  expect(list.querySelectorAll('[role=option][aria-selected=true]')).toHaveLength(1);
  expect(active()).toBe(list.querySelector('[aria-selected=true]'));
  expect(active()?.textContent).toContain(other.base);
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'coin', id: other.base });
});

// Catches: trapping Tab once the list is gone, and Tab that leaves while rows stand there (#17720). The command engine never sees the browser's Tab.
test('Tab moves over the nearest rows and opens none of them, and with the list gone it is left to the browser', () => {
  const { field, type, key, open } = search(true);
  const taken = (shiftKey: boolean) => {
    const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    act(() => {
      field.dispatchEvent(tab);
    });
    return tab.defaultPrevented;
  };
  type('bt');
  expect(taken(false)).toBe(true);
  type('zzzzzzzzzz');
  expect(field.getAttribute('aria-expanded')).toBe('true');
  expect(taken(false)).toBe(true);
  expect(taken(true)).toBe(true);
  // The first empties the line, the second ends the search.
  key('Escape');
  key('Escape');
  expect(field.hasAttribute('aria-activedescendant')).toBe(false);
  expect(field.getAttribute('aria-expanded')).toBe('false');
  expect(taken(false)).toBe(false);
  expect(taken(true)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

// Catches: a Long shortcut on a coin with no future (#17530). Typed sentences go through a different route.
test.each([
  ['GLINT', { k: 'alert', id: 'GLINT', market: 'GLINT-USDC' }],
  ['BTCX', { k: 'trade', id: 'BTCX', market: 'BTCX-PERP', side: 'long' }],
] as const)('the market shortcut for %s only opens a trade on a future', (coin, page) => {
  const { type, key, open } = search(true);
  type(coin);
  key('Enter', { metaKey: true });
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual(page);
});

// Catches: dismissing the room behind a search or accepting a repeated Enter on a money action.
// The command engine alone cannot see which keyboard events reach the page.
test('Escape clears then dismisses search, and a held key cannot open Send', () => {
  const { field, open, key, type } = search(true);
  key('k', { ctrlKey: true });
  expect(document.activeElement).toBe(field);
  type('Markets');
  const room = vi.fn();
  box.addEventListener('keydown', room);
  key('Escape');
  expect(field.value).toBe('');
  expect(field.getAttribute('aria-expanded')).toBe('true');
  key('Escape');
  expect(document.activeElement).not.toBe(field);
  expect(field.getAttribute('aria-expanded')).toBe('false');
  expect(room).not.toHaveBeenCalled();
  key('k', { metaKey: true });
  key('ArrowDown');
  key('Enter', { repeat: true });
  expect(open).not.toHaveBeenCalled();
  key('Enter');
  expect(open).toHaveBeenCalledOnce();
  expect(open.mock.calls[0]![0]).toEqual({ k: 'people' });
});

// Catches: "sign in" still standing after signing in with the keyboard, so that the next order was typed behind it and never understood.
test.each([false, true])('after something was done from the line, it opens empty again (desktop %s)', (desktop) => {
  const { field, key, type, who } = search(desktop),
    start = vi.fn(async () => {});
  act(() => who.set(known({ as: 'visitor', name: null, blocked: null, next: { words: 'Sign in', start } })));
  type('sign in');
  key('Enter');
  expect(start).toHaveBeenCalledOnce();
  act(() => field.blur());
  act(() => field.focus());
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe('');
});

// Catches: an answer and a chart still offering the original order while Home shows only the unfilled part.
// The id and price stay fixed. Only the filled quantity changes under an open question.
test.each([false, true])('a partial fill immediately changes what is waiting on the chart and in search (desktop %s)', (desktop) => {
  const { type, orders, plug } = search(desktop, true),
    pending = partial<Order>({ id: 'one', market: btc.id, kind: 'limit', price: '50000', side: 'buy', size: '3', trigger: null }),
    fill = (filled: string) => act(() => orders.set(known([{ ...pending, filled }]))),
    check = (left: string) => {
      expect(box.querySelector('output')?.textContent).toBe(`Buy ${left}`);
      const words = `Buy ${left} BTC`;
      expect(soon(plug)[0]?.name).toBe(words);
      expect(box.querySelector('.a-told')?.textContent).toContain(words);
    };
  fill('0');
  type('what are my open orders?');
  check('3');
  fill('0.87655');
  check('2.12345');
  fill('2.5');
  check('0.5');
  const resized = { ...pending, filled: '2.5', size: '2.7' };
  act(() => orders.set(known([resized])));
  check('0.2');
  act(() => orders.set({ is: 'old', value: [resized], at: 0 }));
  expect(box.textContent).toContain('being checked');
  act(() => orders.set(known([])));
  expect(box.querySelector('output')?.textContent).toBe('');
  expect(box.textContent).toContain('No order waits');
});

// Catches: Home and the phone offering "Day limit $500" with a button that did nothing, because only the desk had a place for the question that follows.
test.each([
  ['Home', true],
  ['the phone', false],
])('a day limit said on %s is read first, and set once by one more press', async (_, laptop) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const set = vi.fn(async () => ({ result: 'done' as const, words: 'Day limit 500 USDC.' })),
      rules = partial<Rules>({
        dayLoss: { now: null, coming: null },
        pause: { now: null, coming: null },
        count: { now: null, coming: null },
        done: null,
        met: null,
        today: { lost: '0', trades: null, until: Date.now() + 9e6 },
      }),
      { open, type, key } = search(laptop, false, null, {
        rest: partial<NonNullable<Plug['rest']>>({
          find: () => [],
          asks: cell(known([])),
          rules: cell(known(rules)),
          before: () => ({ takes: ['When today’s loss reaches 500 USDC, new trades wait.', 'Nothing lost today.'], refused: null }),
          do: set,
        }),
      }),
      later = () => vi.setSystemTime(Date.now() + 2_000);
    type('day limit 500');
    later();
    key('Enter');
    expect(box.textContent).toContain('When today’s loss reaches $500, new trades wait.');
    // A doubled press of the Enter that opened it confirms nothing.
    key('Enter');
    expect(set).not.toHaveBeenCalled();
    later();
    key('Enter');
    key('Enter');
    await act(async () => {});
    expect(set).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledWith({ do: 'rule', dayLoss: { most: '500', hard: true } });
    expect(open.mock.calls.at(-1)![0]).toMatchObject({ k: 'told', good: true });
  } finally {
    vi.useRealTimers();
  }
});

/** An account with one agent at work, whose stop is asked for in the search. */
const agentStop = () => {
  const stop = vi.fn(async () => ({ result: 'done' as const, words: 'No agent works any more.' }));
  return {
    stop,
    rest: partial<NonNullable<Plug['rest']>>({
      find: () => [],
      asks: cell(known([])),
      agents: cell(
        known([
          partial<Agent>({
            id: 'a',
            name: 'Regular buy',
            state: 'runs',
            result: '0',
            limits: partial<Agent['limits']>({ lossADay: '50' }),
            wishes: [],
          }),
        ]),
      ),
      before: () => ({ takes: ['Every agent stops now.'], refused: null }),
      do: stop,
    }),
  };
};
// Catches: a second Enter on the phone confirming what can't be taken back, because its search confirmed every question the same way.
test.each([
  ['Home', true],
  ['the phone', false],
])('what loses something is not confirmed by a plain Enter on %s', async (_, laptop) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const { stop, rest } = agentStop(),
      { type, key } = search(laptop, false, null, { rest }),
      later = () => vi.setSystemTime(Date.now() + 2_000);
    type('stop all agents');
    later();
    key('Enter');
    expect(box.textContent).toContain('Every agent stops now.');
    later();
    key('Enter');
    await act(async () => {});
    expect(stop).not.toHaveBeenCalled();
    const button = [...box.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Stop all agents'))!;
    act(() => button.click());
    await act(async () => {});
    expect(stop).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
// Catches: Enter on "Back" confirming what somebody just decided against.
test('Enter on Back is left to that button, which goes back and does nothing else', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const { stop, rest } = agentStop(),
      { type, key } = search(true, false, null, { rest });
    type('stop all agents');
    vi.setSystemTime(Date.now() + 2_000);
    key('Enter');
    const back = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Back')!,
      press = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => {
      back.focus();
      back.dispatchEvent(press);
    });
    // The browser presses the button by itself, as long as nobody takes the key away from it.
    expect(press.defaultPrevented).toBe(false);
    act(() => back.click());
    expect(box.textContent).not.toContain('Every agent stops now.');
    expect(stop).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
// Catches: "Review" on a button that does it at once, and "Open" on one that asks first.
test('the button says whether a press asks first or does it at once', () => {
  const { rest } = agentStop(),
    unread = cell<never>(),
    { type } = search(true, false, null, {
      rest,
      person: partial<NonNullable<Plug['person']>>({
        can: (what) => what === 'be findable',
        me: cell(known(partial<Me>({ handle: 'nia', findable: false, handleChanges: null }))),
        before: () => ({ takes: [], refused: null }),
        standing: unread,
        security: unread,
        devices: unread,
        keys: unread,
        traders: unread,
        telling: unread,
        settings: unread,
      }),
    }),
    word = () => box.querySelector('.main-do')?.textContent ?? '';
  type('stop all agents');
  expect(word()).toMatch(/^Review/);
  type('find me by my handle');
  expect(box.textContent).toContain('Let others find me by my handle');
  expect(word()).toMatch(/^Do it/);
});

const guarded = partial<Position>({
    market: btc.id,
    side: 'short',
    size: '1',
    guardsRead: 'known',
    mark: '52000',
    profit: '0',
    stop: { orderId: 's', trigger: '51000', result: null, open: null },
    target: { orderId: 't', trigger: '48000', result: null, open: null, ahead: '2000' },
  }),
  waits = (id: string, price: string): Order =>
    partial<Order>({ id, market: btc.id, side: 'buy', role: 'entry', size: '1', filled: '0', price, trigger: null }),
  arriving = partial<Move>({
    id: 'one',
    kind: 'deposit',
    state: 'moving',
    late: true,
    expected: null,
    asset: 'USDC',
    needs: null,
    problem: null,
    now: { words: 'on its way' } as never,
    amount: '50',
    from: { where: 'wallet' },
    arrives: '50',
    to: { where: 'trading' },
  }),
  NONE = cell(known([])),
  NO_MONEY: Partial<Money> = {
    people: NONE,
    gaps: NONE,
    places: NONE,
    ways: NONE,
    statements: NONE,
    mayLeave: cell<string>(),
    activity: () => cell<never>(),
  } as never,
  NEXT_ASKED = ['upcoming', 'comes next', 'what comes next', 'What’s next?', 'what happens next', 'was kommt als Nächstes'];
const told = () => ({
  title: box.querySelector('.found')?.textContent ?? '',
  lines: [...box.querySelectorAll('.a-told p')].map((x) => [...x.querySelectorAll('span,strong')].map((y) => y.textContent).join(': ')),
});
// Catches: "I can't answer that yet" right above the card on Home that says it, and on the phone a page in the place of the answer (#19821).
test.each([false, true])('"what comes next" is answered with the lines of the card, the soonest first (desktop %s)', (desktop) => {
  const { type, key, open, orders } = search(desktop, false, null, {
    positions: cell<readonly Position[]>(known([guarded])),
    quotes: cell(known({ [btc.id]: partial<Quote>({ mark: '50000' }) })),
    money: partial<Money>({ ...NO_MONEY, moves: cell<readonly Move[]>(known([arriving])) }),
  });
  for (const words of NEXT_ASKED) {
    type(words);
    expect(told().title, words).toContain('3 things come by themselves');
    expect(told().lines, words).toEqual([
      'Deposit arrives: late, +$50.00',
      'BTC stop loss: at 51,000, 2.0% away',
      'BTC take profit: at 48,000, +$2,000.00',
    ]);
  }
  act(() => orders.set(known([waits('a', '49500'), waits('b', '40000'), waits('c', '30000')])));
  expect(told().title).toContain('6 things come by themselves');
  expect(told().title).toContain('These are the next 5.');
  expect(told().lines).toHaveLength(5);
  expect(told().lines[1]).toBe('Buy 1 BTC: at 49,500, 1.0% away');
  expect(told().lines.join()).not.toContain('30,000');
  key('Enter');
  expect(open.mock.calls.map(([page]) => page)).toEqual([{ k: 'next' }]);
});
// Catches: "nothing" said while an order, a stop or the whole list may be there and nobody has read it.
test.each([false, true])('"what comes next" says nothing waits only once all of it was read (desktop %s)', (desktop) => {
  const { type, orders } = search(desktop);
  type('what comes next');
  expect(told().title).toContain('No scheduled activity or pending price triggers.');
  for (const [now, words] of [
    [{ is: 'loading' }, 'Reading upcoming activity…'],
    [{ is: 'old', value: [], at: 0 }, 'Checking upcoming activity…'],
    [{ is: 'unknown', why: 'fetch failed' }, 'Upcoming activity can’t be read right now.'],
  ] as const) {
    act(() => orders.set(now));
    expect(told().title, now.is).toContain(words);
    expect(told().title, now.is).not.toContain('Nothing');
  }
});
// Catches: lines that look like all there is while the orders beside them weren't read, or the exits of a trade.
test('"what comes next" says that more may come where a part wasn’t read', () => {
  const positions = cell<readonly Position[]>(known([guarded])),
    { type, orders } = search(true, false, null, { positions });
  type('what comes next');
  expect(told().title).not.toContain('There may be more');
  act(() => orders.set({ is: 'unknown', why: 'fetch failed' }));
  expect(told().lines).toHaveLength(2);
  expect(told().title).toContain('Upcoming activity can’t be read right now. There may be more.');
  act(() => orders.set(known([])));
  act(() => positions.set(known([guarded, partial<Position>({ market: other.id, side: 'long', size: '1', guardsRead: 'unknown' })])));
  expect(told().title).toContain('can’t be read right now. There may be more.');
});
// Catches: what a target brings and how much is bought, readable over a shoulder in the answer while Home hides it.
test('"what comes next" hides its amounts with the others, and keeps the prices', async () => {
  const { type } = search(true, false, null, {
    positions: cell<readonly Position[]>(known([guarded])),
    orders: cell<readonly Order[]>(known([waits('a', '49500')])),
  });
  type('what comes next');
  const off = openVeil({ read: () => true, watch: () => () => undefined });
  try {
    await act(async () => undefined);
    expect(told().lines.join()).toMatch(/BTC take profit: at 48,000, \+\$••••/);
    expect(told().lines.join()).toMatch(/Buy •••• BTC: at 49,500/);
    expect(told().title).not.toContain('2,000');
  } finally {
    off();
  }
});
