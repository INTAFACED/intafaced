// @vitest-environment happy-dom
/** The card of the last 24 hours keeps the last day that was known, with its time, while the newest is read. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import type { Account, Change, Event, Holding, Known, Live, Market, Plug, Position, Who } from '../../plug.ts';
import type { Gap, Money } from '../../plug/money.ts';
import type { Rest } from '../../plug/rest.ts';
import { answersFrom } from '../../live/rest/index.ts';
import * as whole from '../../live/say/whole.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { While as OnPhone } from '../phone/home.tsx';
import { asked } from './asked.tsx';
import { While as OnLaptop } from './home.tsx';
import { became, sinceUnknown, useSince } from './since.ts';
import { AwayIs } from './stage-lists.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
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
const made = (coins: string): Change => ({
  from: '100',
  to: String(100 + Number(coins)),
  deposits: '0',
  withdrawals: '0',
  trading: '0',
  coins,
  funding: '0',
  fees: '0',
  by: [{ asset: 'BTC', where: 'trading', made: coins, exact: coins, had: '100' }],
});
const btc = partial<Holding>({ asset: 'BTC', where: 'trading', value: '104', sold: true });

// Catches: a correct daily total listed the wallet's coins under the copy (#17994) when no individual gains were available.
test('the copy names only its own coins while the daily change is known as one sum', () => {
  const day: Change = { from: '100', to: '104', deposits: '0', withdrawals: '0', trading: '0', coins: '4', funding: '0', fees: '0' };
  const wallet = partial<Holding>({ asset: 'ETH', where: 'wallet', value: '500', aside: true });
  const change = cell<Change>({ is: 'known', value: day, at: 0 });
  const plug = partial<Plug>({
    change: () => change,
    holdings: cell<readonly Holding[]>({ is: 'known', value: [wallet, btc], at: 0 }),
  });
  expect(became(plug, '1D', null)).toMatchObject({ coins: '4', unread: [{ asset: 'BTC' }] });
});

// Catches: a day's move of coins that came minutes ago left out of the sum in silence (beta, 31 Dec 2026).
test('names the coins whose beginning nobody knows, and only those', () => {
  const lie = (...all: Partial<Holding>[]) =>
    cell<readonly Holding[]>({ is: 'known', value: all.map((one) => partial<Holding>(one)), at: 0 });
  const eth = { asset: 'ETH', name: 'Ethereum', where: 'orders', value: '9500' } as const;
  expect(
    sinceUnknown(made('4'), lie(eth, { asset: 'USDC', where: 'orders', value: '10000' }, { asset: 'BTC', where: 'trading', value: '104' })),
  ).toBe('Ethereum in your wallet for orders isn’t in this sum: since when you have it isn’t recorded.');
  expect(sinceUnknown(made('4'), lie({ asset: 'USDC', where: 'orders', value: '10000' }))).toBeNull();
  // A part of it went out again: nothing was made with it, and it is still named.
  const [by] = [[{ where: 'wallet', asset: 'ETH', made: '0', had: '4', exact: '0.0004' }] as const];
  const sent = { asset: 'ETH', name: 'Ethereum', where: 'wallet', value: '10', day: null } as const;
  expect(sinceUnknown({ ...made('4'), by }, lie(sent))).toContain('Ethereum in your wallet isn’t in this sum');
  expect(sinceUnknown({ ...made('4'), by }, lie({ ...sent, day: '0' }))).toBeNull();
  expect(sinceUnknown(made('4'), lie(eth, { asset: 'WBTC', name: 'Bitcoin', where: 'protected', value: '5' }))).toBe(
    'Ethereum and Bitcoin in your wallet for orders and your protected money aren’t in this sum: since when you have them isn’t recorded.',
  );
});

// Catches: "Reading what changed…" in an empty card for as long as one list was slow, where the day of a minute ago was known (25 Dec 2026).
test('the last known day stands with its time until the newest is there, and never for the time somebody was away', () => {
  const change = cell<Change>({ is: 'loading' }),
    holdings = cell<readonly Holding[]>({ is: 'loading' }),
    away = cell({ is: 'known', value: null, at: 0 } as Known<never>),
    at = Date.now() - 5 * 60_000;
  const plug = partial<Plug>({
    change: () => change,
    changeSince: () => change,
    events: cell<readonly Event[]>({ is: 'loading' }),
    holdings,
    daily: partial<NonNullable<Plug['daily']>>({ away }),
    seen: partial<NonNullable<Plug['seen']>>({
      day: cell<Change>({ is: 'old', value: made('4'), at }),
      holdings: cell<readonly Holding[]>({ is: 'old', value: [btc], at }),
    }),
  });
  let until = 0;
  const Shown = () => {
    const { is, last, came } = useSince();
    until = came;
    return <>{is ? `${is.made} ${is.each.map((x) => x.name).join()} ${last ?? 'now'}` : 'none'}</>;
  };
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Shown />
      </HouseIs.Provider>,
    ),
  );
  expect(box.textContent).toMatch(/^4 BTC, part sold As of \d/);
  act(() => change.set({ is: 'unknown', why: 'It could not be read.' }));
  expect(box.textContent).toMatch(/^4 BTC, part sold As of \d/);
  act(() => change.set({ is: 'known', value: made('-1.5'), at: Date.now() }));
  expect(box.textContent).toBe('-1.5 BTC now');
  // Catches: a trade of two minutes ago in the sum of the last 24 hours and missing under it until the page was loaded again (beta, 27 Dec 2026).
  expect(until).toBeGreaterThan(Date.now());
  // what happened since they left was never seen before
  act(() => {
    change.set({ is: 'loading' });
    away.set({ is: 'known', value: { since: Date.now() - 9 * 3_600_000 }, at: 0 } as never);
  });
  expect(box.textContent).toBe('none');
  expect(until).toBeLessThanOrEqual(Date.now());
  act(() => root.unmount());
});

// Catches: −$2.82 as the sum of the last 24 hours for a minute after a trade had lost $185, while the total above it was of now already (#19814). The
// reading says itself that it is old, and types can't tell that from one that still ends at the total.
test('after a sale no sum from before it stands on the card, its page or in an answer, on the laptop and on the phone', () => {
  const day = (trading: string, to: string): Change => ({
      from: '10000',
      to,
      deposits: '0',
      withdrawals: '0',
      trading,
      coins: '0',
      funding: '0',
      fees: '0',
      by: [],
    }),
    is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
    fixed = <T,>(value: T) => cell<T>(is(value)),
    change = cell<Change>(is(day('-2.82', '9997.18'))),
    has = (all: string) => is(partial<Account>({ everything: all, inTrading: all, equity: all })),
    account = cell<Account>(has('9997.18')),
    sold = partial<Event>({
      id: 'sale',
      at: Date.now() - 1000,
      what: 'stop',
      words: 'SOL sold',
      market: 'SOL-PERP',
      amount: '-185.11',
      state: 'done',
    }),
    events = fixed<readonly Event[]>([sold]),
    who = fixed(partial<Who>({ as: 'person', name: null, blocked: null })),
    positions = fixed<readonly Position[]>([partial<Position>({ market: 'BTC-PERP', side: 'long', profit: '4' })]),
    markets = fixed<readonly Market[]>([partial<Market>({ id: 'SOL-PERP', base: 'SOL', kind: 'perp', group: 'crypto' })]);
  const gaps = fixed<readonly Gap[]>([]);
  const rest = answersFrom(
    partial<Parameters<typeof answersFrom>[0]>({ who, account, day: change, positions, markets, reach: 0, now: Date.now }),
    () => whole,
  );
  const plug = partial<Plug>({
    who,
    account,
    positions,
    markets,
    events,
    orders: fixed([]),
    trades: fixed([]),
    holdings: fixed<readonly Holding[]>([]),
    money: partial<Money>({ gaps, people: cell({ is: 'loading' }), activity: (() => cell({ is: 'loading' })) as never }),
    change: () => change,
    rest: partial<Rest>(rest),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <div id="laptop">
          <OnLaptop />
        </div>
        <div id="phone">
          <OnPhone quiet={false} />
        </div>
        <div id="page">
          <AwayIs />
        </div>
      </HouseIs.Provider>,
    ),
  );
  const cards = () => ['laptop', 'phone', 'page'].map((id) => box.querySelector(`#${id}`)!.textContent),
    answers = () =>
      ['why am i down today', 'what did i make today', 'what happened while i was away'].map((t) => {
        const x = asked(plug, t, false);
        return JSON.stringify([x?.title, x?.lines, x?.topic?.text, x?.foot]);
      }),
    all = () => [...cards(), ...answers()];
  for (const one of all()) expect(one).toContain('2.82');
  // the sale is in the account, and what changed was read before it
  act(() => {
    account.set(has('9812.07'));
    change.set({ is: 'old', value: day('-2.82', '9997.18'), at: Date.now() - 5000 });
  });
  for (const one of all()) {
    expect(one).not.toContain('2.82');
    expect(one).toMatch(/Checking/);
  }
  for (const one of cards()) expect(one).toMatch(/Your trades and other fees–.*SOL sold/);
  // of an account that had made nothing before
  act(() => change.set({ is: 'old', value: day('0', '10000'), at: Date.now() - 5000 }));
  for (const one of all()) expect(one).not.toMatch(/\$0\.00|Nothing changed|nothing/);
  for (const one of cards()) expect(one).toMatch(/Your trades and other fees–.*SOL sold/);
  act(() => change.set(is(day('-187.93', '9812.07'))));
  for (const one of all()) expect(one).toContain('187.93');
  // a new account: what changed ends at the sum of now, and begins only after its first trade (#19828)
  act(() => {
    account.set(has('9940.77'));
    change.set(is({ ...day('0', '9940.77'), from: '9940.77', misses: true }));
  });
  for (const one of all()) {
    expect(one).not.toMatch(/\$0\.00|Nothing changed|nothing|isn’t known/);
    expect(one).toMatch(/Checking/);
  }
  for (const one of cards()) expect(one).toMatch(/Your trades and other fees–.*SOL sold/);
  // two minutes later its record still begins after that trade: from then on it says from when it is counted, and what isn't in it (#19837)
  const from = new Date(2026, 11, 28, 13, 4).getTime(),
    trade = from - 60_000,
    late = (made: string, misses: Change['misses']) => is({ ...day(made, '9940.77'), from: '9940.77', misses }),
    sentence = /Your first trade at 13:03[^.]* isn’t in this sum\./;
  act(() => change.set(late('0', { from, trade })));
  for (const one of all()) {
    expect(one).not.toMatch(/Checking|Nothing changed|in 24 hours|You are up/);
    expect(one).toMatch(/since 13:04/i);
    expect(one).toMatch(sentence);
  }
  for (const one of cards()) expect(one).toMatch(/\$0\.00.*SOL sold/);
  act(() => change.set(late('-5.5', { from, trade: null })));
  for (const one of all()) {
    expect(one).toMatch(/5\.50/);
    expect(one).toMatch(/since 13:04/i);
    expect(one).toMatch(/What trading made before 13:04[^.]* isn’t in this sum\./);
  }
  // read before another trade ended: then it is being checked like every other
  act(() => change.set({ is: 'old', value: { ...day('0', '9950'), misses: { from, trade } }, at: Date.now() - 5000 }));
  for (const one of all()) {
    expect(one).toMatch(/Checking/);
    expect(one).not.toMatch(/\$0\.00|isn’t in this sum|isn’t known/);
  }
  // from when it is counted isn't known: no figure stands, and it isn't being checked either
  act(() => change.set(late('0', { from: null, trade })));
  for (const one of all()) {
    expect(one).not.toMatch(/Checking|\$0\.00|Nothing changed|since \d/);
    expect(one).toMatch(sentence);
  }
  for (const one of cards()) expect(one).toMatch(/–.*SOL sold/);
  act(() => change.set(is(day('-59.23', '9940.77'))));
  for (const one of all()) expect(one).toContain('59.23');
  // who really made nothing keeps it
  act(() => {
    account.set(has('10000'));
    change.set(is(day('0', '10000')));
  });
  for (const one of cards()) expect(one).toContain('$0.00');
  for (const one of all()) expect(one).not.toMatch(/Checking/);
  // Catches: "Nothing changed." while what happened was still being read, or couldn't be.
  act(() => events.set({ is: 'loading' }));
  for (const one of cards()) expect(one).toMatch(/Checking what changed…/);
  act(() => events.set({ is: 'unknown', why: 'The service could not be reached.' }));
  for (const one of cards()) expect(one).not.toMatch(/Nothing changed|Checking/);
  act(() => events.set(is([])));
  for (const one of cards()) expect(one).toContain('Nothing changed.');
  // Catches: $0.00 for the last 24 hours over "This isn’t known", with a MetaMask open that was never connected for trading (beta, 2 Jan 2027).
  const words = 'This wallet isn’t connected for trading. Its trading account isn’t shown';
  act(() => {
    gaps.set(is([partial<Gap>({ id: 'trading', where: 'trading', words, unconnected: true })]));
    events.set({ is: 'unknown', why: 'This wallet is not connected to your account. Connect it first.' });
  });
  for (const one of cards()) expect(one).toContain('–');
  for (const one of [...cards(), answers()[0], answers()[2]]) {
    expect(one).not.toMatch(/\$0\.00|nothing|Nothing changed/);
    expect(one).toContain(`${words}.`);
  }
  // what their other wallet made is known, and says what isn't in it
  act(() => change.set(is(day('-185.11', '9814.89'))));
  for (const one of [...cards(), answers()[0], answers()[2]]) {
    expect(one).toContain('185.11');
    expect(one).toContain(`${words}.`);
  }
  // once it is connected, nothing made is nothing made
  act(() => {
    gaps.set(is([]));
    change.set(is(day('0', '10000')));
  });
  for (const one of cards()) expect(one).toContain('$0.00');
  act(() => root.unmount());
});
