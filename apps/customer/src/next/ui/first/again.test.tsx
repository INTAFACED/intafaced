// @vitest-environment happy-dom
/** Home opened again over a copy. TEST figures. */
import { act, useContext, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it } from 'vitest';
import type { Account, Known, Live, Plug, Position } from '../../plug.ts';
import type { Copied, CopyPart, Found } from '../../plug/copy.ts';
import { HouseIs, useOpen, type House } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { Opens, useOpens } from '../phone/opens.ts';
import { Around, CostliestTenMinutes, ReadLine } from './book.tsx';
import { FirstHome, Reading } from './reading.tsx';
import type { First } from './entry.ts';
import { askedSource, endReplay } from '../../base/replay-of.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// What shows a read account comes with the first one. These tests are about what stands there then.
beforeAll(() => Reading.prefetch());
const partial = <T,>(some: Partial<T>): T => some as T;
const HOUR = 3_600_000,
  READ = Date.now() - 2 * HOUR,
  LEFT = Date.now() - HOUR;
const known = <T,>(value: T, at = Date.now()): Known<T> => ({ is: 'known', value, at });
function cell<T>(first: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => all.delete(tell)),
    set(next) {
      now = next;
      all.forEach((tell) => tell());
    },
  };
}
const worth = (everything: string): Account => partial<Account>({ everything });

it('the copied account still has its recorded peak on return after the public reading ends', () => {
  const plug = partial<Plug>({
    quotes: cell(known({})),
    markets: cell(known([])),
    who: cell({ is: 'loading' }),
    positions: cell(known([])),
    holdings: cell(known([])),
    orders: cell(known([])),
    account: cell(known(worth('5200'))),
  });
  const chart = {
    words: 'Recorded balances',
    points: [
      { t: READ - HOUR, v: 7654 },
      { t: READ, v: 5100 },
    ],
  };
  const made = partial<Copied>({ address: null, at: READ, copied: READ, past: null, chart });
  const first = partial<First>({
    active: true,
    copied: true,
    waits: false,
    now: { at: 'copied', made, found: null, asks: null, refused: null },
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  for (const phone of [true, false]) {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <FirstHome first={first}>
            <ReadLine phone={phone} />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
    expect(box.querySelector('.ft-past')?.textContent).toContain('7,654');
    expect(box.textContent).not.toContain('No history yet');
  }
  act(() => root.unmount());
});

// Catches: the sum of the public read of two hours ago coming back over their own, as if it were of now, until every part was read again.
it('stands on their own last figure, says from when it is, and never goes back to the public read', () => {
  const account = cell<Account>({ is: 'loading' }),
    seen = cell<Account>({ is: 'old', value: worth('5200'), at: LEFT });
  const plug = partial<Plug>({
    quotes: cell({ is: 'loading' }),
    markets: cell({ is: 'loading' }),
    who: cell({ is: 'loading' }),
    positions: cell({ is: 'loading' }),
    holdings: cell({ is: 'loading' }),
    orders: cell({ is: 'loading' }),
    account,
    seen: { account: seen, holdings: cell({ is: 'loading' }) },
    worth: () => cell({ is: 'loading' }),
  });
  const publicRead = partial<Plug>({
    quotes: plug.quotes,
    markets: plug.markets,
    who: plug.who,
    positions: cell(known([])),
    holdings: cell(known([])),
    orders: cell(known([])),
    account: cell(known(worth('5000'), READ)),
  });
  const made = partial<Copied>({ address: null, at: READ, copied: READ, past: null });
  const first = partial<First>({
    active: true,
    copied: false,
    waits: false,
    copy: partial<CopyPart>({ view: () => publicRead }),
    now: { at: 'copied', made, found: partial<Found>({ address: null, at: READ, history: null }), asks: null, refused: null },
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  const draw = () =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <FirstHome first={first}>
            <ReadLine />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
  const head = () => box.querySelector('.hero-sum')!.textContent;
  draw();
  expect(head()).toMatch(/^What you had .+\$5,200\.00Reading your account…$/);

  // the first of the four answers is there, and the others still aren't
  act(() => {
    account.set(known(worth('5300')));
    seen.set(known(worth('5300')));
  });
  expect(head()).toContain('$5,300.00');
  expect(head()).not.toContain('What you had');

  // another room and back
  act(() => root.render(null));
  draw();
  expect(head()).toContain('$5,300.00');
  act(() => root.unmount());
});

// Catches: the way to the costliest ten minutes gone from Home while an account is only read, as for somebody signed out who borrows one. The house
// around such an account has no rooms, so the line has to ask the house outside it.
it('an account that is only read still leads to its costliest ten minutes, and says that it had some only once they were found', () => {
  const went: string[] = [],
    began = cell<number | null>({ is: 'loading' }),
    asked: unknown[] = [],
    plug = partial<Plug>({
      replay: partial<NonNullable<Plug['replay']>>({ ahead: (from) => (asked.push(from), began) }),
      quotes: cell(known({})),
      markets: cell(known([])),
      who: cell(known(partial<Extract<ReturnType<Plug['who']['read']>, { is: 'known' }>['value']>({ as: 'visitor' }))),
      positions: cell(known([])),
      holdings: cell(known([])),
      orders: cell(known([])),
      account: cell(known(worth('0'))),
    }),
    found = partial<Found>({
      address: null,
      book: 'public-1',
      at: READ,
      others: [],
      there: '5100',
      here: '5100',
      elsewhere: null,
      history: null,
      dollars: '5100',
      trades: [],
      orders: [],
      coins: [],
      left: [],
      leftInAll: 0,
      turned: [],
    }),
    first = partial<First>({
      active: true,
      visitor: true,
      copied: false,
      waits: false,
      now: { at: 'read', found, asks: null, refused: null, made: null, visiting: true },
      copy: partial<CopyPart>({ view: () => partial<Plug>({ ...plug, replay: undefined }) }),
    }),
    box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, leave: (to) => void went.push(to.room) })}>
        <FirstHome first={first}>
          <CostliestTenMinutes />
        </FirstHome>
      </HouseIs.Provider>,
    ),
  );
  const line = box.querySelector('button');
  // Catches: "You had ten costly minutes" over an account that never had any, 26 Dec 2026.
  expect(asked).toEqual([{ book: 'public-1' }]);
  expect(line?.textContent).toContain('Looking for the ten minutes');
  act(() => began.set(known<number | null>(null)));
  expect(line?.textContent).toContain('No costly ten minutes to show here');
  act(() => began.set({ is: 'unknown', why: '' }));
  expect(line?.textContent).toBe('This account had ten costly minutes. What would you have done?↗');
  act(() => began.set(known<number | null>(READ)));
  expect(line?.textContent).toMatch(/^This account had ten costly minutes: .+, \d\d:\d\d\. What would you have done\?/);
  act(() => line!.click());
  expect(went).toEqual(['replay']);
  act(() => root.unmount());
});

// Catches: "This account had ten costly minutes" on a copy before anybody had looked, and its press asking for the copy's own minutes instead (#19944).
it.each([
  ['a borrowed account', { address: null, book: 'public-1' }, { book: 'public-1' }],
  [
    'a pasted account',
    { address: '0x2222222222222222222222222222222222222222', book: null },
    { address: '0x2222222222222222222222222222222222222222' },
  ],
])('the copy of %s offers the ten minutes of the account it came from, and only once there are some', (_which, whose, from) => {
  const went: string[] = [],
    asked: unknown[] = [],
    began = cell<number | null>({ is: 'loading' }),
    plug = partial<Plug>({
      replay: partial<NonNullable<Plug['replay']>>({ ahead: (one) => (asked.push(one), began) }),
      quotes: cell(known({})),
      markets: cell(known([])),
      who: cell({ is: 'loading' }),
      positions: cell(known([])),
      holdings: cell(known([])),
      orders: cell(known([])),
      account: cell(known(worth('5200'))),
    }),
    made = partial<Copied>({ address: whose.address, at: READ, copied: READ, past: null }),
    of = (found: Found | null) =>
      partial<First>({ active: true, copied: true, waits: false, now: { at: 'copied', made, found, asks: null, refused: null } }),
    box = document.createElement('div'),
    root = createRoot(box),
    draw = (first: First) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug, leave: (to) => void went.push(to.room) })}>
            <FirstHome first={first}>
              <CostliestTenMinutes />
            </FirstHome>
          </HouseIs.Provider>,
        ),
      ),
    line = () => box.querySelector('button');
  draw(of(partial<Found>({ ...whose, at: READ, history: null })));
  expect(asked).toEqual([from]);
  expect(line()?.textContent).toContain('Looking for the ten minutes');
  act(() => began.set(known<number | null>(null)));
  expect(line()).toBeNull();
  act(() => began.set({ is: 'unknown', why: '' }));
  expect(line()).toBeNull();
  act(() => began.set(known<number | null>(READ)));
  expect(line()?.textContent).toMatch(/had ten costly minutes: .+, \d\d:\d\d\. What would you/);
  act(() => line()!.click());
  expect(went).toEqual(['replay']);
  expect(askedSource()).toEqual({ from, copied: READ });
  endReplay();

  // The reading has ended. A pasted address stays with the copy; whose a borrowed one was nobody knows any more, so nothing is offered.
  draw(of(null));
  expect(line() !== null).toBe(whose.address !== null);
  act(() => root.unmount());
});

// Catches: beside a borrowed account "Sign in" at the top of the phone did nothing, and neither did any coin that the account has no trade in, 27 Dec 2026.
it('beside an account that is only read, what belongs to everybody still opens, and nothing of the reader’s own does', () => {
  const went: string[] = [],
    empty = partial<Plug>({
      quotes: cell(known({})),
      markets: cell(known([])),
      who: cell({ is: 'loading' }),
      positions: cell(known([])),
      holdings: cell(known([])),
      orders: cell(known([])),
      account: cell(known(worth('0'))),
    }),
    theirs = partial<Plug>({
      ...empty,
      whatIf: () => ({ change: '0', equity: null, openProfit: '0', free: null, positions: [] }),
      positions: cell(known([partial<Position>({ market: 'BTC-PERP', side: 'short', size: '1', mark: '100', value: '100', profit: '0' })])),
    }),
    found = partial<Found>({
      address: null,
      at: READ,
      others: [],
      history: null,
      dollars: '0',
      trades: [],
      orders: [],
      coins: [],
      left: [],
      turned: [],
    }),
    first = partial<First>({
      active: true,
      visitor: true,
      copied: false,
      waits: false,
      now: { at: 'read', found, asks: null, refused: null, made: null, visiting: true },
      copy: partial<CopyPart>({ view: () => theirs }),
    }),
    pages: Page[] = [{ k: 'coin', id: 'BTC' }, { k: 'coin', id: 'XRP' }, { k: 'markets' }, { k: 'worth' }, { k: 'activity' }],
    box = document.createElement('div'),
    root = createRoot(box);
  function Desktop() {
    const open = useOpen();
    return pages.map((page, i) => <button key={i} type="button" onClick={() => open('', page)} />);
  }
  function Phone() {
    const open = useOpens();
    return pages.map((page, i) => <button key={i} type="button" onClick={() => open(page, -1)} />);
  }
  function Top() {
    const house = useContext(HouseIs),
      open = useOpens();
    return (
      <>
        <button type="button" onClick={() => house.leave?.({ room: 'door' })} />
        <button type="button" onClick={() => open({ k: 'account' }, -1)} />
      </>
    );
  }
  const press = (what: JSX.Element): string[] => {
    went.length = 0;
    act(() =>
      root.render(
        <HouseIs.Provider
          value={partial<House>({
            plug: empty,
            leave: (to) => void went.push(to.room),
            open: (_lane, _at, _id, page) => void went.push(page && 'id' in page ? `${page.k} ${page.id}` : String(page?.k)),
          })}
        >
          <Opens.Provider value={(page) => void went.push(page && 'id' in page ? `${page.k} ${page.id}` : String(page?.k))}>
            <FirstHome first={first}>{what}</FirstHome>
          </Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    for (const button of box.querySelectorAll('button')) act(() => button.click());
    return [...went];
  };
  // Also the coin it has a trade in: from a list of the market that is a coin like every other.
  expect(press(<Desktop />)).toEqual(['coin BTC', 'coin XRP', 'markets']);
  expect(press(<Phone />)).toEqual(['coin BTC', 'coin XRP', 'markets']);
  expect(press(<Top />)).toEqual([]);
  expect(
    press(
      <Around>
        <Top />
      </Around>,
    ),
  ).toEqual(['door', 'account']);
  act(() => root.unmount());
});
