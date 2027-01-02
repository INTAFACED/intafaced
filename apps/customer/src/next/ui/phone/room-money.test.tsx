// @vitest-environment happy-dom
/** What the phone's Money says of what can leave and what is held, beside the laptop's Money over the same account. TEST figures. */
import { readFileSync } from 'node:fs';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { preprocessCSS, resolveConfig } from 'vite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Account, Holding, Known, Live, Plug, Who } from '../../plug.ts';
import type { Activity, Gap, Money, Move, Place, Stuck, Way } from '../../plug/money.ts';
import type { Pay, PayNow } from '../../plug/pay.ts';
import type { Account as KeptAccount } from '../../plug/protected.ts';
import { add, sub } from '../../base/dec.ts';
import { cover } from '../../base/veil.ts';
import { written } from '../../live/money/cents.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { PlaceIs } from '../columns/money.tsx';
import { MoneyRoom as LaptopMoney } from '../glass/money.tsx';
import type { RoomProps } from '../glass/stage.tsx';
import { Opens } from './opens.ts';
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
    who: live(partial<Who>({ as: 'person', name: null, blocked: null })),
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
  expect(parts.map(([name]) => name)).toEqual(['Free in trading', 'Your wallet', 'Margin in use']);
  const says = phone(plug);
  expect(says.map((x) => x.split(' ')[0])).toEqual(parts.map(([, figure]) => figure));
  expect(says).toEqual(['$8,069.08 in trading', '$1,236.56 in wallet', '$696.00 margin in use']);
  // and under the veil none of the three can be read
  for (const x of says) expect(cover(x)).not.toMatch(/\d/);
});

// Catches: "$3,000.00 in protected money" under "Can leave now $7,009.74", which reads as money that can leave (#20554).
test('a place of which nothing can leave says that its money is held, beside the ones that can', () => {
  const sums = { protected: '3000', savings: '40', ideas: '30', orders: '20' } as const,
    shut = (Object.keys(sums) as (keyof typeof sums)[]).map((where) => place(where, sums[where], '0', [held('other', sums[where])]));
  const plug = plugOf({
    places: [place('trading', '6500', '6500'), place('wallet', '509.74', '509.74'), ...shut],
    mayLeave: '7009.74',
    everything: '10099.74',
  });
  expect(phone(plug)).toEqual([
    '$6,500.00 in trading',
    '$509.74 in wallet',
    '$3,000.00 held in protected money',
    '$40.00 held in savings',
    '$30.00 held with your ideas and copies',
    '$20.00 held for orders from your wallet',
  ]);
});

test('waiting orders are named as on the laptop, and also where nothing at all can leave', () => {
  const orders = plugOf({
    places: [place('trading', '1000', '700', [held('positions', '200.5'), held('orders', '99.5')])],
    mayLeave: '700',
    everything: '1000',
  });
  expect(laptop(orders).map(([name, figure]) => `${figure} ${name}`)).toEqual([
    '$700.00 Free in trading',
    '$200.50 Margin in use',
    '$99.50 Behind your orders',
  ]);
  expect(phone(orders)).toEqual(['$700.00 in trading', '$200.50 margin in use', '$99.50 behind your orders']);
  const all = plugOf({ places: [place('trading', '50', '0', [held('positions', '50')])], mayLeave: '0', everything: '50' });
  expect(phone(all)).toEqual(['$50.00 margin in use']);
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

// Catches: "$23.20 in wallet" under the big figure and "$23.21" under "Balances", on one screen (the beta, 30 Dec 2026).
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

// Catches: $500.00 given to an idea that trades by itself gone from the phone's Money without a word, while the laptop's named it (#20491).
test('what lies with ideas that trade by themselves is a part of the total on both faces, and is named when it can’t be read', () => {
  const words = 'The balance of your ideas and copies couldn’t be read',
    mine = plugOf({
      places: [place('trading', '500', '500'), place('ideas', '500', '0', [held('other', '500')])],
      mayLeave: '500',
      everything: '1000',
    }),
    silent = plugOf({
      places: [place('trading', '500', '500'), place('ideas', '0', '0', [], 'unknown')],
      mayLeave: '500',
      everything: '500',
      gaps: [{ id: 'ideas', where: 'ideas', words, asset: null, amount: null, since: 1 }],
    });
  expect(laptop(mine).map(([name, sum]) => [name, sum])).toContainEqual(['Ideas and copies', '$500.00']);
  phone(mine);
  expect(
    texts('.place')
      .filter((one) => one.includes('Ideas and copies'))
      .join(),
  ).toContain('$500.00');
  laptop(silent);
  expect(texts('.m-all p').join()).toContain(words);
  phone(silent);
  expect(box.querySelector('.places')!.textContent).toContain(words);
});

// ---- a wallet with dollars and none of the network's own coin
const noCoin = (dollars: string, amount = dollars, chainId = 84532): Stuck => ({
    ...held('other', amount),
    words: 'Waiting for the network’s fee',
    parts: [
      {
        id: `gas-${chainId}`,
        words: 'Needs ETH on TEST net for the network fee',
        market: null,
        amount,
        free: null,
        lacks: { coin: 'ETH', network: 'TEST net', chainId, dollars },
      },
    ],
  }),
  paying = (plug: Plug, now: Partial<PayNow>): Plug => ({
    ...plug,
    pay: partial<Pay>({
      here: live(true),
      now: live({ most: null, off: null, links: true, chainId: 84532, ...now }),
      people: live([]),
      items: live([]),
      elsewhere: live([]),
      came: live(null),
    }),
  }),
  lead = (): string => box.querySelector('.lead-in')!.textContent!,
  under = (): string => box.querySelector('.m-all p')!.textContent!;

// Catches: "Can leave now $0.00", "$300.00 held in wallet" over 300 dollars that can be paid to somebody by name right away (#20463).
test('dollars without the network’s own coin are paid by name on both faces, and are held on neither', () => {
  const plug = paying(plugOf({ places: [place('wallet', '300', '0', [noCoin('300')])], mayLeave: '0', everything: '300' }), {
    most: '300',
  });
  expect(laptop(plug)).toEqual([['Your wallet', '$300.00', '100.0%, ']]);
  expect(box.querySelector('.m-keys small')?.textContent).toContain('can be paid by name');
  expect(box.querySelector('.m-keys')?.textContent).not.toContain('held');
  expect(under()).toBe('$300.00 of it can be paid by name now');
  expect(phone(plug)).toEqual(['$300.00 to pay by name']);
  expect(lead()).toMatch(/^Can be paid by name now\$300\.00/);
});

test('what can be paid by name is never more than its service says, and what can’t be paid says why as before', () => {
  const bare = plugOf({ places: [place('wallet', '360', '0', [noCoin('300', '360')])], mayLeave: '0', everything: '360' });
  // 40 are signed away, and another coin worth 60 can't be paid by name
  expect(phone(paying(bare, { most: '260' }))).toEqual(['$260.00 to pay by name', '$100.00 held in wallet']);
  expect(laptop(paying(bare, { most: '260' })).map(([name, figure]) => [name, figure])).toEqual([
    ['Your wallet', '$260.00'],
    ['Kept back', '$100.00'],
  ]);
  // nobody can be paid by name: its service is away, stopped, silent or on another network
  for (const none of [
    bare,
    paying(bare, { most: null }),
    paying(bare, { most: '260', off: 'TEST off' }),
    paying(bare, { most: '260', chainId: 1 }),
  ]) {
    expect(phone(none)).toEqual(['$360.00 held in wallet']);
    expect(lead()).toMatch(/^Can leave now\$0\.00/);
  }
});

test('beside money that can leave it is said as well, and a cent of rounding is never told as held', () => {
  const plug = paying(
    plugOf({
      places: [place('trading', '500', '500'), place('wallet', '300.01', '0', [noCoin('300.006', '300.01')])],
      mayLeave: '500',
      everything: '800.01',
    }),
    { most: '300.006' },
  );
  // the wallet has one sum on the whole screen, and the cent that nobody is promised is named
  expect(phone(plug)).toEqual(['$500.00 in trading', '$300.01 to pay by name', 'less $0.01 rounding']);
  expect(lead()).toMatch(/^Can leave now\$500\.00/);
  expect(laptop(plug).map(([name, figure]) => [name, figure])).toEqual([
    ['Free in trading', '$500.00'],
    ['Your wallet', '$300.01'],
  ]);
  expect(under()).toBe('$500.00 can leave now, $300.00 more by name');
});

// Catches: the wallet's own page with "Can leave now $0.00", and "Send money" as its only way, which asks for the network's coin first (#20463).
test('the wallet’s own page offers paying by name first and names the coin only for an address', () => {
  const bare = plugOf({ places: [place('wallet', '300', '0', [noCoin('300')])], mayLeave: '0', everything: '300' }),
    way = partial<Way>({ asset: 'USDC', from: 'wallet', to: 'somebody', off: { words: 'TEST no coin', until: null } }),
    ways = { ...bare, money: { ...bare.money!, ways: live([way]) } };
  show(paying(ways, { most: '300' }), <PlaceIs where="wallet" />);
  expect(box.textContent).toContain('Can be paid by name now, free$300.00');
  expect(box.textContent).toContain('Sending to an address, or moving it, needs ETH on TEST net.');
  expect(box.textContent).not.toMatch(/Can leave now|Waiting for/);
  expect(box.textContent).toMatch(/Pay somebody by name.*Send to an address/);
  // Catches: a coin that is asked for although an address is paid without it.
  show(paying(ways, { most: '300', addresses: true }), <PlaceIs where="wallet" />);
  expect(box.textContent).toContain('Moving it between your own places needs ETH on TEST net.');
  show(ways, <PlaceIs where="wallet" />);
  expect(box.textContent).toMatch(/Can leave now\$0\.00.*Waiting for the network’s fee.*Send money/);
});

test('"You can spend" is the first figure on both, and only the laptop has all they have beside it, also while a place isn’t read', () => {
  const spends = (more: Partial<Has>): Plug => ({
      ...plugOf({ places: [TRADING, WALLET], mayLeave: '9305.64', everything: '10001.64', ...more }),
      spend: {
        now: live({
          now: '1236.56',
          atShop: null,
          stillComing: '0',
          bills: null,
          parts: [{ pocket: 'wallet' as const, amount: '1236.56' }],
        }),
        trading: loading,
        mayLeave: () => false,
      },
    }),
    both = (plug: Plug): string[] => {
      show(plug, <LaptopMoney {...partial<RoomProps>({ trail: [] })} />);
      const there = [...texts('.m-spend > h2, .m-spend > strong'), ...texts('.m-all > h2, .m-all > strong')];
      show(plug, <PhoneMoney />);
      expect(texts('.lead-in h1, .lead-in strong')).toEqual(there.slice(0, 2));
      expect(box.textContent).not.toMatch(/can leave now/i);
      return there;
    };
  expect(both(spends({}))).toEqual(['You can spend', '$1,236.56', 'Everything you have', '$10,001.64']);
  // Catches: a new person whose $10,000 lies in Trading reading "You can spend $0.00" first. While a place isn't read nobody knows what all of it is.
  const nothing = { now: '0', atShop: null, stillComing: '0', bills: null, parts: [{ pocket: 'wallet' as const, amount: '0' }] };
  const none = (more: Partial<Has>): Plug => ({ ...spends(more), spend: { now: live(nothing), trading: loading, mayLeave: () => false } });
  show(none({}), <LaptopMoney {...partial<RoomProps>({ trail: [] })} />);
  expect(texts('.m-total h2, .m-total strong')).toEqual(['Everything you have', '$10,001.64', 'You can spend', 'Nothing now']);
  show(none({}), <PhoneMoney />);
  expect(texts('.lead-in h1, .lead-in strong')).toEqual(['Everything you have', '$10,001.64']);
  expect(box.querySelector('.lead-in')?.textContent).toContain('You can spend: nothing now');
  expect(box.querySelector('.lead-in')?.textContent).not.toContain('$0.00');
  const gap = partial<Gap>({ id: 'trading', where: 'trading', words: 'TEST not read', asset: null, amount: null });
  expect(both(spends({ places: [WALLET], everything: '1236.56', mayLeave: '1236.56', gaps: [gap] }))[2]).toBe('What could be read');
});

// Catches: a person without protected money who has to know its name and search for it (the beta, 1 Jan 2027).
test('leads whoever has no protected money to it, on the phone and on the laptop, and nobody else', () => {
  const base = plugOf({ places: [TRADING, WALLET], mayLeave: '9305.64', everything: '10001.64' }),
    kept = (many: number | null, here = true, more: Partial<Plug> = {}): Plug => ({
      ...base,
      who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
      protected: partial<NonNullable<Plug['protected']>>({
        here: live(here),
        accounts: many === null ? loading : live(Array.from({ length: many }, () => partial<KeptAccount>({}))),
      }),
      ...more,
    }),
    said = (plug: Plug): [boolean, boolean] => {
      phone(plug);
      const onPhone = texts('.places .ln-row').some((x) => x.startsWith('Protected money'));
      laptop(plug);
      return [onPhone, texts('.m-kept-row').some((x) => x.startsWith('Protected money'))];
    };
  expect(said(kept(0))).toEqual([true, true]);
  for (const plug of [kept(1), kept(null), kept(0, false), kept(0, true, { mode: 'watching' }), base])
    expect(said(plug)).toEqual([false, false]);
  const open = vi.fn();
  for (const room of [<PhoneMoney key="phone" />, <LaptopMoney key="laptop" {...partial<RoomProps>({ trail: [] })} />]) {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: kept(0), open })}>
          <Opens.Provider value={open}>{room}</Opens.Provider>
        </HouseIs.Provider>,
      ),
    );
    const row = [...box.querySelectorAll('button')].find(
      (x) => x.textContent?.includes('Protected money') && x.textContent.includes('Set up'),
    )!;
    act(() => row.click());
    expect(open.mock.lastCall).toContainEqual({ k: 'account', act: { do: 'protect' } });
  }
});

// Catches: protected money whose warnings reach no closed app, without a word of it in Money, and the word where a device of theirs does hear.
test('says at their protected money that warnings come only while the app is open, and only while that is so', () => {
  const PROTECTED: Place = { ...WALLET, where: 'protected', name: 'Protected money', keptBy: 'Your own rules' },
    base = plugOf({ places: [TRADING, PROTECTED], mayLeave: '9305.64', everything: '10001.64' }),
    words = (many: number, state: 'on' | 'not set up' | null): boolean[] => {
      const plug: Plug = {
        ...base,
        who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
        protected: partial<NonNullable<Plug['protected']>>({
          here: live(true),
          accounts: live(Array.from({ length: many }, () => partial<KeptAccount>({}))),
        }),
        person: partial<NonNullable<Plug['person']>>({
          telling: state === null ? loading : live({ ways: [{ way: 'push' as const, state, to: null, words: '' }], about: [] }),
        }),
      };
      phone(plug);
      const onPhone = texts('.places .ln-row').some((x) => x.includes('Warnings only while the app is open'));
      laptop(plug);
      return [onPhone, texts('.m-kept-row').some((x) => x.includes('warnings only while the app is open'))];
    };
  expect(words(1, 'not set up')).toEqual([true, true]);
  for (const [many, state] of [
    [1, 'on'],
    [1, null],
    [0, 'not set up'],
  ] as const)
    expect(words(many, state)).toEqual([false, false]);
});

/** The phone's own sheet, for as long as `look` takes. */
const inItsLook = async (look: () => void): Promise<void> => {
  // happy-dom doesn't read a rule inside a rule, so the sheet is written out for a browser that doesn't either.
  const file = `${import.meta.dirname}/phone.css`,
    old = { transformer: 'lightningcss', lightningcss: { targets: { chrome: 100 << 16 } } } as const,
    config = await resolveConfig({ configFile: false, css: old }, 'build'),
    sheet = document.head.appendChild(document.createElement('style'));
  try {
    sheet.textContent = (await preprocessCSS(readFileSync(file, 'utf8'), file, config)).code;
    box.className = 'ph';
    look();
  } finally {
    sheet.remove();
  }
};

// Catches: "Dollars that wait can e…" under Savings, where the line has to say what that balance is for (#22838).
test('the line under a balance goes on in a second line and is never cut off', () =>
  inItsLook(() => {
    phone(plugOf({ places: [TRADING, place('savings', '0', '0')], mayLeave: '9305.64', everything: '10001.64' }));
    const line = [...box.querySelectorAll('.places .place .ln small')].find((x) => x.textContent === 'Dollars that wait can earn here')!;
    expect(getComputedStyle(line).whiteSpace).toBe('normal');
  }));

// Catches: "@trader_0123456789ab received $9.…" under Transfers: the amount stands behind the name, and every new account has a long one (#23227).
test('a transfer to a long name goes on in a second line and its amount is never cut off', () =>
  inItsLook(() => {
    const plug = plugOf({ places: [TRADING, WALLET], mayLeave: '9305.64', everything: '10001.64' }),
      paid = partial<Move>({
        id: 'm1',
        kind: 'send',
        state: 'arrived',
        from: { where: 'wallet' },
        to: { where: 'somebody', name: '@trader_0123456789ab', address: '0x1' },
        now: { where: 'somebody', words: '' },
        asset: 'USDC',
        amount: '9.1',
        arrives: '9.1',
        fee: '0',
        needs: null,
        steps: [],
        endedAt: Date.now(),
      });
    show(partial<Plug>({ ...plug, money: partial<Money>({ ...plug.money, moves: live([paid]) }) }), <PhoneMoney />);
    const line = [...box.querySelectorAll('.ln b')].find((x) => x.textContent === '@trader_0123456789ab received $9.10')!;
    expect(getComputedStyle(line).whiteSpace).toBe('normal');
  }));

// Catches: "This wallet is not connected to your account. Connect it first." on the laptop and only "Not read" on the phone, with no button, for
// somebody who came with MetaMask and never allowed trading, while Home and the desk had both ways on (#22992).
test('a wallet that was never connected for trading has its line and both ways on in Money, on both faces', () => {
  const pressed: string[] = [],
    press = (name: string) => async () => void pressed.push(name),
    plug = plugOf({
      places: [place('trading', '0', '0', [], 'unknown'), place('wallet', '12', '12')],
      mayLeave: '12',
      everything: '12',
      gaps: [
        partial<Gap>({
          id: 'trading',
          where: 'trading',
          words: 'This wallet isn’t connected for trading. Its trading account isn’t shown',
          asset: null,
          amount: null,
          unconnected: true,
        }),
      ],
    }),
    line = 'MetaMask isn’t connected for trading yet.',
    unread = { is: 'unknown', why: 'This wallet is not connected to your account. Connect it first.' } as const,
    shutPlug = partial<Plug>({
      ...plug,
      account: { read: () => unread, watch: () => () => undefined },
      who: live(
        partial<Who>({
          as: 'person',
          name: null,
          blocked: line,
          next: {
            words: 'Allow trading',
            allows: true,
            start: press('allow'),
            shut: { words: line, other: { words: 'Use your INTAFACED wallet', start: press('ours') } },
          },
        }),
      ),
    });
  for (const room of [<LaptopMoney key="l" {...partial<RoomProps>({ trail: [] })} />, <PhoneMoney key="p" />]) {
    pressed.length = 0;
    show(shutPlug, room);
    expect(texts('.wallet-shut > span:first-child')).toEqual([line]);
    const ways = [...box.querySelectorAll<HTMLButtonElement>('.wallet-shut button')];
    expect(ways.map((x) => x.textContent)).toEqual(['Allow trading', 'Use your INTAFACED wallet']);
    act(() => ways.forEach((x) => x.click()));
    expect(pressed).toEqual(['allow', 'ours']);
    // the same fact stands there once
    expect(box.textContent).not.toMatch(/not connected to your account|trading account isn’t shown/);
  }
});

// Catches: whoever goes back while MetaMask asks and lands on a form that says nothing of the question still standing there (#23792).
test('a question in the wallet that somebody went back from is named in Money on both faces, and one that is asked now isn’t', () => {
  const plug = (left: boolean): Plug => ({
    ...plugOf({ places: [TRADING, WALLET], mayLeave: '9305.64', everything: '10001.64' }),
    pay: partial<NonNullable<Plug['pay']>>({
      here: live(false),
      items: live([]),
      people: live([]),
      elsewhere: live([]),
      asking: live({ name: 'MetaMask', older: false, ...(left ? { left } : {}) }),
    }),
  });
  for (const left of [true, false])
    for (const room of [<PhoneMoney key="phone" />, <LaptopMoney key="laptop" {...partial<RoomProps>({ trail: [] })} />]) {
      show(plug(left), room);
      expect(texts('.wallet-asks')).toEqual(
        left ? ['MetaMask still shows a question you went back from. A yes to it now does nothing.'] : [],
      );
    }
});
