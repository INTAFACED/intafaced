// @vitest-environment happy-dom
/** What the phone's Money says of what can leave and what is held, beside the laptop's Money over the same account. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Holding, Known, Live, Plug } from '../../plug.ts';
import type { Activity, Gap, Money, Place, Stuck } from '../../plug/money.ts';
import { add, sub } from '../../base/dec.ts';
import { cover } from '../../base/veil.ts';
import { written } from '../../live/money/cents.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { MoneyRoom as LaptopMoney } from '../glass/money.tsx';
import type { RoomProps } from '../glass/stage.tsx';
import { MoneyRoom as PhoneMoney } from './room-money.tsx';

// The picture is drawn on a canvas, and nothing here is about it.
vi.mock('../glass/money-picture.tsx', () => ({ CENT: 0.01, Picture: ({ children }: { children?: unknown }) => children }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: Date.now() };
    return { read: () => now, watch: () => () => undefined };
  },
  loading: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => undefined };

const held = (why: Stuck['why'], amount: string): Stuck => ({ why, words: `TEST ${why}`, amount, until: null }),
  place = (where: Place['where'], value: string, mayLeave: string, stuck: readonly Stuck[] = [], read: Place['read'] = 'known'): Place => ({
    where,
    name: where,
    keptBy: 'TEST',
    address: null,
    value,
    mayLeave,
    stuck,
    read,
    at: Date.now(),
  }),
  has = (asset: string, name: string, where: Holding['where'], value: string): Holding =>
    partial<Holding>({ asset, name, where, value, amount: value });

interface Has {
  places: readonly Place[];
  mayLeave: string;
  everything: string;
  holdings?: readonly Holding[];
  gaps?: readonly Gap[];
}
const plugOf = ({ places, mayLeave, everything, holdings = [], gaps = [] }: Has): Plug =>
  partial<Plug>({
    markets: live([]),
    holdings: live(holdings),
    account: live(partial<Account>({ everything })),
    trades: live([]),
    orders: live([]),
    positions: live([]),
    dangers: live([]),
    holds: live([]),
    events: live([]),
    money: partial<Money>({
      ways: live([]),
      moves: live([]),
      people: live([]),
      statements: live([]),
      years: live([]),
      places: live(places),
      gaps: live(gaps),
      mayLeave: live(mayLeave),
      activity: () =>
        Object.assign(live(partial<Activity>({ lines: [], sums: partial<Activity['sums']>({ in: '0', out: '0', fees: '0' }) })), {
          older: async () => false,
        }),
    }),
  });

let box: HTMLElement, root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const show = (plug: Plug, room: JSX.Element): void =>
    act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{room}</HouseIs.Provider>)),
  texts = (of: string): string[] => [...box.querySelectorAll(of)].map((x) => x.textContent ?? '');
/** Under "Can leave now" on the phone: each figure with its words. */
const phone = (plug: Plug): string[] => (show(plug, <PhoneMoney />), texts('.lead-in p > span'));
/** The parts of all the money on the laptop: name, figure, and its share with whether it can leave. */
const laptop = (plug: Plug): string[][] => {
  show(plug, <LaptopMoney {...partial<RoomProps>({ trail: [] })} />);
  return [...box.querySelectorAll('.m-keys button')].map((b) => [
    b.querySelector('span .whole')!.textContent!,
    b.querySelector('b')!.textContent!,
    b.querySelector('small .share')!.textContent!,
  ]);
};

const TRADING = place('trading', '8765.08', '8069.08', [held('positions', '696')]),
  WALLET = place('wallet', '1236.56', '1236.56');

// Catches: "Can leave now $9,305.64" over places that come to $10,001.64, and no word on the phone of the $696.00 between them (28 Dec 2026).
test('the phone says what is held behind the trades, in the figures of the laptop', () => {
  const plug = plugOf({ places: [TRADING, WALLET], mayLeave: '9305.64', everything: '10001.64' }),
    parts = laptop(plug);
  expect(parts.map(([name]) => name)).toEqual(['Free in trading', 'Your wallet', 'Behind your trades']);
  const says = phone(plug);
  expect(says.map((x) => x.split(' ')[0])).toEqual(parts.map(([, figure]) => figure));
  expect(says).toEqual(['$8,069.08 in trading', '$1,236.56 in wallet', '$696.00 behind your trades']);
  // and under the veil none of the three can be read
  for (const x of says) expect(cover(x)).not.toMatch(/\d/);
});

test('waiting orders are named as on the laptop, and also where nothing at all can leave', () => {
  const orders = plugOf({
    places: [place('trading', '1000', '700', [held('positions', '200.5'), held('orders', '99.5')])],
    mayLeave: '700',
    everything: '1000',
  });
  expect(laptop(orders).map(([name, figure]) => `${figure} ${name}`)).toEqual([
    '$700.00 Free in trading',
    '$200.50 Behind your trades',
    '$99.50 Behind your orders',
  ]);
  expect(phone(orders)).toEqual(['$700.00 in trading', '$200.50 behind your trades', '$99.50 behind your orders']);
  const all = plugOf({ places: [place('trading', '50', '0', [held('positions', '50')])], mayLeave: '0', everything: '50' });
  expect(phone(all)).toEqual(['$50.00 behind your trades']);
});

test('without a trade nothing is said to be held, and what isn’t read says so', () => {
  const free = plugOf({ places: [place('trading', '500', '500'), WALLET], mayLeave: '1736.56', everything: '1736.56' });
  expect(phone(free)).toEqual(['$500.00 in trading', '$1,236.56 in wallet']);
  const gap = partial<Gap>({ id: 'trading', where: 'trading', words: 'TEST not read', asset: null, amount: null });
  const unread = plugOf({
    places: [place('trading', '0', '0', [held('positions', '696')], 'unknown'), WALLET],
    mayLeave: '1236.56',
    everything: '1236.56',
    gaps: [gap],
  });
  expect(phone(unread)).toEqual(['$1,236.56 in wallet', 'Trading not read']);
  const limit = plugOf({
    places: [place('trading', '500', '0', [held('check', '500')]), WALLET],
    mayLeave: '1236.56',
    everything: '1736.56',
  });
  expect(phone(limit)).toEqual(['$1,236.56 in wallet', 'Trading not known']);
  const none = { ...plugOf({ places: [], mayLeave: '0', everything: '0' }), holdings: loading };
  expect(phone(none)).toEqual([]);
});

// Catches: "$23.20 in wallet" under the big figure and "$23.21" under "Where it lies", on one screen (the beta, 30 Dec 2026).
test('a place has one sum on the whole screen, and its parts come to the figure above them', () => {
  const figure = () => texts('.lead-in strong')[0],
    below = () => texts('.place b').filter((x) => x.startsWith('$'));
  // 21.63 dollars and 0.001 ETH at $1,577
  const { places } = written({ holdings: [], places: [place('wallet', '23.207', '23.207')] }),
    wallet = places[0]!;
  expect([wallet.value, wallet.mayLeave]).toEqual(['23.21', '23.2']);
  expect(phone(plugOf({ places, mayLeave: wallet.mayLeave, everything: wallet.value }))).toEqual([
    '$23.21 in wallet',
    'less $0.01 rounding',
  ]);
  expect(below()).toEqual(['$23.21']);
  // the figure is the one that Search, the laptop and the form have: no cent more than there is
  expect(figure()).toBe('$23.20');

  // the same beside other places, one of which holds something back
  const all = written({
      holdings: [],
      places: [
        place('trading', '500.006', '400.006', [held('positions', '100')]),
        place('spending', '7.129', '7.129'),
        place('wallet', '23.207', '23.207'),
      ],
    }).places,
    may = add('0', ...all.map((p) => p.mayLeave)),
    says = phone(plugOf({ places: all, mayLeave: may, everything: add('0', ...all.map((p) => p.value)) })),
    dollars = (x: string): string => /\$([\d.]+)/.exec(x)![1]!,
    free = says.filter((x) => / in (trading|wallet)$| to spend$/.test(x)),
    less = says.filter((x) => x.startsWith('less '));
  expect([free.length, less.length]).toEqual([3, 1]);
  expect(`$${sub(add('0', ...free.map(dollars)), dollars(less[0]!))}`).toBe(figure());
  expect(figure()).toBe(`$${may}`);
  expect(free.slice(1).map(dollars)).toEqual(below().slice(1).map(dollars));

  // and beside one that couldn't be read
  const unread = plugOf({ places: [place('trading', '0', '0', [], 'unknown'), wallet], mayLeave: '23.20', everything: '23.21' });
  expect(phone(unread)).toEqual(['$23.21 in wallet', 'less $0.01 rounding', 'Trading not read']);
});

// Catches: "Ethereum 0.0%" of a coin worth $3.00 (28 Dec 2026).
test('a share of more than nothing is never written as 0.0%, on either screen', () => {
  const plug = plugOf({
    places: [place('trading', '9998', '9998'), place('wallet', '3', '3')],
    mayLeave: '10001',
    everything: '10001',
    holdings: [has('USDC', 'Dollars', 'trading', '9998'), has('ETH', 'Ethereum', 'wallet', '3')],
  });
  expect(laptop(plug).map(([name, , share]) => [name, share])).toEqual([
    ['Free in trading', '100.0%, '],
    ['Your wallet', '<0.1%, '],
  ]);
  phone(plug);
  expect(texts('.m-of button')).toEqual(['Dollars100.0%', 'Ethereum<0.1%']);
  expect(texts('.place .dim')).toEqual(['100%', '<0.1%']);
});
