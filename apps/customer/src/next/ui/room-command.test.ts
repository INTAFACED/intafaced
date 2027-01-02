/** The plainest words of somebody who has never been here, typed into the search of Home and of the phone. */
import { expect, it, vi } from 'vitest';
import { did } from '../base/command/did.ts';
import { marginStore, pickIn } from '../base/ticket-terms.ts';
import { aloneAsked } from '../base/alone-of.ts';
import { billAsked } from '../base/bill-asked.ts';
import { around } from '../base/around.ts';
import { FIRST } from '../base/recorded.ts';
import type { Account, Live, Market, Plug, Position } from '../plug.ts';
import { createSay } from '../live/say/index.ts';
import type { Also, AlsoIdea, AlsoRun } from '../plug/also.ts';
import type { CopyNow, CopyPart } from '../plug/copy.ts';
import type { Money, MoneyPreview, Somebody } from '../plug/money.ts';
import { asked, understood } from './glass/asked.tsx';
import { createRoomCommand } from './room-command.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const copied = partial<Extract<CopyNow, { at: 'copied' }>>({ at: 'copied', made: { address: `0x${'ab'.repeat(20)}`, copied: 1 } as never });
const boxOf = (as: 'visitor' | 'person', phone: boolean, more: Partial<Plug> = {}) => {
  const visit = vi.fn(),
    go = vi.fn(),
    plug = partial<Plug>({
      mode: 'practice',
      markets: live([]),
      positions: live<Position[]>([]),
      holdings: live([]),
      orders: live([]),
      dangers: live([]),
      trades: live([]) as never,
      watchlist: { ...live([]), set: () => undefined },
      quotes: live({}),
      account: live(partial<Account>({})),
      who: live({ as, name: null, blocked: null }) as Plug['who'],
      quote: () => live({}) as never,
      book: () => live({ bids: [], asks: [] }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      ...(as === 'person' ? { copy: partial<CopyPart>({ now: live<CopyNow>(copied) }) } : {}),
      ...more,
    }),
    { c, lead } = createRoomCommand({ plug, here: () => null, go, visit, onColours: () => undefined, phone });
  c.open();
  return { c, visit, go, lead, plug };
};

// Catches: a desk shortcut still usable after sign-out. A static list or a check only at open misses this change before Enter.
it('offers the scan list only on the signed-in desktop and rechecks ownership before leaving', () => {
  let who: 'person' | 'visitor' = 'person';
  const { c, lead, visit, go } = boxOf('person', false, {
    who: { read: () => ({ is: 'known', value: { as: who, name: null, blocked: null }, at: 0 }), watch: () => () => undefined },
  });
  c.type('my scans');
  const row = c.read().rows[0]!;
  expect(row.id).toBe('place:my-scans');
  expect(lead(row)).toBeNull();
  who = 'visitor';
  c.run(row);
  expect(visit).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
  c.close();

  const own = boxOf('person', false);
  own.c.type('my scans');
  own.c.run(own.c.read().rows[0]);
  expect(own.visit.mock.calls.map(([at]) => at)).toEqual([{ room: 'desk', deskSearch: 'my scans' }]);
  expect(own.go).not.toHaveBeenCalled();
  own.c.close();
  for (const view of [boxOf('person', true), boxOf('person', false, { mode: 'watching' }), boxOf('person', false, { replayAt: 1 })]) {
    view.c.type('my scans');
    expect(view.c.read().rows.some((r) => r.id === 'place:my-scans')).toBe(false);
    view.c.close();
  }
});

// Catches: a complete payment being treated as a request for another form while the account is unavailable.
it.each([false, true])('keeps a payment on its named route up to review (phone: %s)', (phone) => {
  const to = '0x' + '12'.repeat(20),
    other = '0x' + '34'.repeat(20),
    people = live([partial<Somebody>({ name: 'Mira', address: to }), partial<Somebody>({ name: 'Mina', address: other })]),
    ready = partial<MoneyPreview>({ arrives: '4', fee: '1', problems: [] }),
    preview = vi.fn(() => ready),
    { c, lead, go } = boxOf('person', phone, {
      mode: 'test',
      money: partial<Money>({
        people,
        ways: live([]),
        places: live([]),
        moves: live([]),
        gaps: live([]),
        statements: live([]),
        mayLeave: live('0'),
        preview,
      }),
    });
  for (const name of ['Mira', 'Mina']) {
    c.type('send 5 from trading to ' + name);
    expect(c.read().rows[0]).toMatchObject({
      title: expect.stringContaining('from trading to ' + name),
      note: expect.stringContaining('USDC arrives'),
    });
    expect(lead(c.read().rows[0])).toEqual({
      k: 'suremoney',
      draft: { do: 'send', amount: '5', asset: 'USDC', from: 'trading', to: name === 'Mira' ? to : other },
    });
  }
  c.type('send 5 to Mira');
  expect(c.read().rows[0]?.title).toContain('from your wallet to Mira');
  const words = 'Reading your account.';
  preview.mockReturnValue({ ...ready, problems: [{ field: 'account', weight: 'stops', words }] });
  for (const line of ['send 5 from wallet to Mira', 'send 5 to Mira', 'withdraw 5 from trading to ' + to]) {
    c.type(line);
    const { rows } = c.read();
    expect(rows[0]).toMatchObject({ id: 'money', note: '', off: words, acts: [] });
    expect(rows[0]?.title).toContain(line.includes('from trading') ? 'from trading' : 'from your wallet');
    expect(understood(rows)).toBe(true);
    expect(lead(rows[0])).toBeNull();
  }
  c.type('send 5 from trading to Mi');
  expect(c.read().rows[0]).toMatchObject({ id: 'money', off: expect.stringContaining('2 people'), acts: [] });
  expect(understood(c.read().rows)).toBe(true);
  expect(lead(c.read().rows[0])).toBeNull();
  expect(go).not.toHaveBeenCalled();
  c.close();
});

// Catches: a second plug for the room reader hid the last action made on the real account.
it.each([false, true])('undo knows the last change made outside search (phone: %s)', (phone) => {
  const { c, plug } = boxOf('person', phone);
  did(plug, { words: 'Changed the stop', undo: { words: 'the stop change', do: { to: 'stay', run: () => undefined } } });
  c.type('undo');
  expect(c.read().rows[0]).toMatchObject({ id: 'step:undo', title: 'Undo the stop change' });
});

// Catches: typing "what needs me" on Home opened the tour when it appeared among the suggestions.
it('only opens the tour when the person chooses it', () => {
  const show = vi.spyOn(around, 'show').mockImplementation(() => undefined);
  around.fits(true);
  try {
    const { c, lead } = boxOf('person', false);
    c.type('wallet');
    expect(lead(c.read().rows[0])).toEqual({ k: 'place', where: 'wallet' });
    c.type('show me around');
    const tour = c.read().rows.find((r) => r.id === 'place:around');
    expect(tour).toBeDefined();
    expect(lead(tour)).toBeNull();
    expect(show).not.toHaveBeenCalled();
    c.run(tour!);
    expect(show).toHaveBeenCalledTimes(1);
  } finally {
    show.mockRestore();
    around.fits(false);
  }
});

// Catches: "desk", "charts" and "home" answered with "I don't understand that yet", and "trade", "account" and "wallet" led somebody with a
// copied account to the row that clears it, right under Enter.
it.each([
  ['person', false],
  ['visitor', false],
  ['person', true],
  ['visitor', true],
] as const)('a plain word opens its room first (%s, phone: %s)', (as, phone) => {
  const { c } = boxOf(as, phone);
  const first = Object.fromEntries(
    'desk trade trading chart charts terminal home portfolio money wallet account settings positions markets prices deposit'
      .split(' ')
      .map((word) => {
        c.type(word);
        return [word, c.read().rows[0]?.id];
      }),
  );
  expect(first).toEqual({
    desk: 'place:desk',
    trade: 'place:desk',
    trading: 'place:desk',
    chart: 'place:desk',
    charts: 'place:desk',
    terminal: 'place:desk',
    home: 'place:home',
    portfolio: 'place:worth',
    money: 'place:money',
    wallet: 'place:wallet',
    account: 'place:account',
    settings: 'place:account',
    positions: phone ? 'place:home' : 'place:desk',
    markets: 'place:markets',
    prices: 'place:markets',
    deposit: 'place:add',
  });
});

it('Enter on "desk" goes there, and somebody signed out reaches Support', () => {
  const { c, visit } = boxOf('visitor', false);
  c.type('desk');
  c.run(c.read().rows[0]!);
  expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'desk' });
  for (const word of ['help', 'support']) {
    c.open();
    c.type(word);
    expect(c.read().rows[0]?.title).toBe('Write to Support');
  }
  c.run(c.read().rows[0]!);
  expect(visit.mock.calls.at(-1)?.[0]).toMatchObject({ room: 'door', part: 'write' });
});

// Catches: nobody is offered the recorded trade any more (owner, 27 Dec 2026), and then no way led to it at all.
it.each([false, true])('the recorded trade is found by its words (phone: %s)', (phone) => {
  const { c, visit } = boxOf('visitor', phone, { replay: partial<NonNullable<Plug['replay']>>({}) });
  for (const words of ['recorded trade', 'take over', '25 december']) {
    c.open();
    c.type(words);
    const row = c.read().rows.find((one) => one.id === 'place:recorded');
    expect(row?.title, words).toBe('Take over a recorded trade');
    c.run(row!);
    expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'desk', part: FIRST });
  }
});

// Catches: a page in the search that isn't running, a press that opens nothing, and "pay" or "link" that lead to a page beside the app before
// the money of the person or the coin.
it.each([false, true])('opens our pages beside the app while they run, phone: %s', (phone) => {
  const opened = vi.fn();
  vi.stubGlobal('window', { open: opened });
  const all = [{ name: 'record', page: 'https://record.test' }, { name: 'payouts', page: 'https://payouts.test' }, { name: 'lab' }];
  const { c, lead } = boxOf('person', phone, { nextDoor: live(all) });
  const first = (words: string) => {
    c.type(words);
    return c.read().rows[0];
  };
  const titles = (words: string) => {
    c.type(words);
    return c.read().rows.map((r) => r.title);
  };
  try {
    for (const words of ['a trader’s record', 'track record', 'trader record'])
      expect(first(words)?.id, words).toBe('place:next-door-record');
    for (const words of ['payouts', 'payout desk', 'payroll']) expect(first(words)?.id, words).toBe('place:next-door-payouts');
    expect(first('payroll')?.note).toBe('A whole list of people, sent at once from your own wallet.');
    expect(first('pay')?.id).toBe('place:people');
    expect(first('desk')?.id).toBe('place:desk');
    expect(first('trade')?.id).toBe('place:desk');
    expect(titles('partner')).not.toContain('Partner desk');
    expect(titles('lab').some((title) => title.includes('lab'))).toBe(false);
    const page = first('payroll');
    expect(lead(page)).toBeNull();
    expect(opened).not.toHaveBeenCalled();
    c.run(page!);
    expect(opened.mock.calls).toEqual([['https://payouts.test', '_blank', 'noopener,noreferrer']]);
  } finally {
    vi.unstubAllGlobals();
  }
});

// Catches: "I don't understand that yet" for a page of ours while our own list can't be read, and a press that opens a page that may be down.
it.each([
  ['laptop', false],
  ['phone', true],
])('says that nobody knows whether a page is open, and opens nothing, %s', (_, phone) => {
  const opened = vi.fn();
  vi.stubGlobal('window', { open: opened });
  const before = [{ name: 'record', page: 'https://record.test' }];
  let now: ReturnType<NonNullable<Plug['nextDoor']>['read']> = { is: 'loading' };
  const { c, lead } = boxOf('person', phone, { nextDoor: { read: () => now, watch: () => () => undefined } });
  const rowsFor = (words: string) => {
    c.type(words);
    return c.read().rows;
  };
  try {
    for (const [state, says] of [
      [{ is: 'loading' }, 'Checking whether this is open…'],
      [{ is: 'unknown', why: 'x' }, 'We can’t check right now whether this is open. We keep trying.'],
      [{ is: 'old', value: before, at: 0 }, 'We can’t check right now whether this is open. We keep trying.'],
    ] as const) {
      now = state;
      for (const [words, name] of [
        ['track record', 'record'],
        ['payouts', 'payouts'],
        ['payroll', 'payouts'],
        ['partner', 'desks'],
      ] as const) {
        const rows = rowsFor(words);
        expect(rows[0], `${words}, ${state.is}`).toMatchObject({ id: `place:next-door-${name}`, off: says });
        expect(rows.filter((r) => r.thing.is === 'line')).toEqual([]);
        expect(lead(rows[0])).toBeNull();
        c.run(rows[0]!);
      }
      for (const [words, id] of [
        ['pay', 'place:people'],
        ['desk', 'place:desk'],
        ['trade', 'place:desk'],
      ] as const)
        expect(rowsFor(words)[0]?.id, words).toBe(id);
      // Nobody asked for them, so they don't stand in the way.
      expect(rowsFor('').some((r) => r.id.startsWith('place:next-door-'))).toBe(false);
    }
    expect(opened).not.toHaveBeenCalled();
    // Read, and not in it: it isn't there. Read, and in it: it opens.
    now = { is: 'known', value: before, at: 0 };
    expect(rowsFor('payroll').some((r) => r.title === 'Payout desk')).toBe(false);
    c.run(rowsFor('track record')[0]!);
    expect(opened).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

// Catches: a room that is offered while its service doesn't answer, and then opens onto nothing.
it.each([false, true])('follow a trader is offered only while its service answers, phone: %s', (phone) => {
  const follow = partial<NonNullable<Plug['follow']>>({}),
    found = (box: ReturnType<typeof boxOf>, words: string) => {
      box.c.open();
      box.c.type(words);
      return box.c.read().rows.find((r) => r.id === 'place:follow');
    };
  const runs = boxOf('person', phone, { follow, nextDoor: live([{ name: 'follow' }]) });
  for (const words of ['follow', 'copy trading', 'follow a trader']) expect(found(runs, words)?.title, words).toBe('Follow a trader');
  runs.c.run(found(runs, 'follow')!);
  expect(runs.visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'follow' });
  expect(found(boxOf('person', phone, { follow, nextDoor: live([{ name: 'lab' }]) }), 'follow a trader')).toBeUndefined();
  expect(found(boxOf('person', phone, { follow }), 'follow a trader')).toBeUndefined();
});

// Catches: the line on Home and phone opening at the exchange's 20× instead of the ticket's 4×.
it.each([false, true])('typed and spoken trades carry the ticket terms from the suggestion to review (phone: %s)', (phone) => {
  const market = 'ETH-PERP',
    line = 'long eth $300 stop 2930',
    draft = {
      do: 'open',
      market,
      side: 'long',
      size: { in: 'quote', amount: '300' },
      kind: 'market',
      stop: '2930',
      target: 'none',
    } as const,
    send = vi.fn();
  const { c, go, lead, plug } = boxOf('person', phone, {
    markets: live([
      partial<Market>({
        id: market,
        base: 'ETH',
        name: 'Ethereum',
        quote: 'USDC',
        group: 'crypto',
        kind: 'perp',
        open: true,
        maxLeverage: 10,
        priceStep: () => '0.1',
      }),
    ]),
    preview: () => ({ problems: [] }) as never,
    quote: () => live({ mark: '3000', change24h: '0' }) as never,
    setting: () => live({ leverage: '20', marginMode: 'isolated' }),
    say: () => ({ draft, problems: [], parts: [{ text: 'eth', means: 'ETH' }], next: [] }),
    send,
  });
  c.type(line);
  const row = () => c.read().rows[0]!;
  expect(lead(row())).toMatchObject({ k: 'sure', draft: { ...draft, leverage: '1', marginMode: 'isolated' } });
  pickIn(marginStore(plug), market, { leverage: '4', marginMode: 'cross' });
  expect(c.turned(row())).toBe(true);
  c.run(row());
  expect(go).not.toHaveBeenCalled();
  for (const spoken of [false, true]) {
    if (spoken) c.say(line);
    expect(row().note).toContain('4× cross');
    expect(lead(row())).toMatchObject({ k: 'sure', draft: { ...draft, leverage: '4', marginMode: 'cross' } });
    expect(send).not.toHaveBeenCalled();
  }
  c.close();
});

// Catches: a visitor or a closed wallet waited forever on an account that only review could help them open.
it.each([false, true])('a trade can reach sign-in and wallet setup without guessing terms (phone: %s)', (phone) => {
  const market = 'ETH-PERP',
    draft = {
      do: 'open',
      market,
      side: 'long',
      kind: 'market',
      size: { in: 'quote', amount: '300' },
      stop: '2930',
      target: 'none',
    } as const;
  for (const as of ['visitor', 'person'] as const) {
    const send = vi.fn();
    const { c, lead } = boxOf(as, phone, {
      markets: live([
        partial<Market>({
          id: market,
          base: 'ETH',
          name: 'Ethereum',
          quote: 'USDC',
          kind: 'perp',
          open: true,
          maxLeverage: 10,
          priceStep: () => '0.1',
        }),
      ]),
      positions: { read: () => ({ is: 'unknown', why: 'Sign in or open your wallet.' }), watch: () => () => {} },
      who: live({
        as,
        name: null,
        blocked: as === 'visitor' ? 'Sign in to trade.' : 'Open your wallet.',
        ...(as === 'person' ? { next: { words: 'Open your wallet', wallet: true as const, start: async () => {} } } : {}),
      }),
      quote: () => live({ mark: '3000', change24h: '0' }) as never,
      preview: () => ({ problems: [] }) as never,
      say: () => ({ draft, problems: [], parts: [{ text: 'eth', means: 'ETH' }], next: [] }),
      send,
    });
    c.type('long eth $300 stop 2930');
    expect(lead(c.read().rows[0])).toEqual({ k: 'sure', draft, said: 'long eth $300 stop 2930' });
    expect(send).not.toHaveBeenCalled();
    c.close();
  }
});

// Catches: "eth orders down" answered with Ethereum's price, so that nobody read what the line still needs (#20451).
it.each([false, true])(
  'a line that moves waiting orders says what is wrong with it, and never the price of its coin (phone: %s)',
  (phone) => {
    const none = 'No ETH orders are waiting.',
      asset = { id: 'ETH', symbol: 'ETH', name: 'Ethereum', group: 'crypto', main: 'ETH-PERP', future: 'ETH-PERP', about: null, own: true },
      { c, plug } = boxOf('person', phone, {
        markets: live([
          partial<Market>({ id: 'ETH-PERP', base: 'ETH', name: 'Ethereum', kind: 'perp', open: true, priceStep: () => '0.1' }),
        ]),
        preview: () => ({ problems: [{ field: 'market', weight: 'stops', words: none }] }) as never,
        daily: {
          alerts: { ...live({ list: [] }), ways: live([]) },
          lists: live([]),
          inbox: live({ unread: 0, list: [] }),
          find: () => [],
          asset: () => live(asset),
          assets: live([asset]),
          board: live({ groups: [], rows: { ETH: { day: '0.02', counts: true } } }),
        } as never,
      }),
      answers = (line: string) => {
        c.type(line);
        const { rows } = c.read();
        return [asked(plug, line, understood(rows), rows[0])?.title ?? null, rows[0]?.off ?? null];
      };
    for (const [line, wrong] of [
      ['eth bids down +10', 'Two directions in one line. Which one?'],
      ['eth bids down 10 20', 'Two steps in one line. Which one?'],
      ['eth orders down', 'By how much?'],
      ['move my eth orders up', 'By how much?'],
      ['eth orders down 10', none],
    ] as const)
      expect(answers(line), line).toEqual([null, wrong]);
    // A question about the coin, or about those orders, stays one.
    for (const line of ['is eth down', 'how are eth orders down']) expect(answers(line)[0], line).toBe('Ethereum is up 2.00% in 24 hours');
    c.close();
  },
);

it.each([false, true])('shares Lab and Stop automated trading under availability and watching restrictions (phone: %s)', (phone) => {
  let rooms: ReturnType<NonNullable<Plug['nextDoor']>['read']> = { is: 'known', value: [{ name: 'lab' }], at: 0 };
  const lab = {} as NonNullable<Plug['lab']>,
    alone = {} as NonNullable<Plug['alone']>,
    before = aloneAsked.read();
  const { c, visit, lead } = boxOf('person', phone, {
    lab,
    alone,
    nextDoor: { read: () => rooms, watch: () => () => undefined },
  });
  c.type('strategy');
  const labRow = c.read().rows[0];
  expect(labRow).toMatchObject({ id: 'place:lab', title: 'Backtest an idea' });
  expect(lead(labRow)).toBeNull();
  c.run(labRow!);
  expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'lab' });
  expect(aloneAsked.read()).toBe(before);

  // When lab isn't running, Backtest an idea disappears while Stop what trades by itself stays reachable.
  rooms = { is: 'known', value: [], at: 0 };
  c.open();
  c.type('strategy');
  expect(c.read().rows.some((r) => r.id === 'place:lab')).toBe(false);
  c.type('stop everything');
  const aloneRow = c.read().rows[0];
  expect(aloneRow).toMatchObject({ id: 'place:alone', title: 'Stop automated trading' });
  expect(lead(aloneRow)).toBeNull();
  expect(aloneAsked.read()).toBe(before);
  c.run(aloneRow!);
  expect(aloneAsked.read()).toBe(before + 1);
  expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'lab' });
  c.close();

  // Borrowed/watching plugs expose neither entry.
  const watching = boxOf('person', phone, {
    mode: 'watching',
    borrowed: partial<NonNullable<Plug['borrowed']>>({ address: null }),
    lab,
    alone,
    nextDoor: live([{ name: 'lab' }]),
  });
  watching.c.type('strategy');
  expect(watching.c.read().rows.some((r) => r.id === 'place:lab')).toBe(false);
  watching.c.type('stop everything');
  expect(watching.c.read().rows.some((r) => r.id === 'place:alone')).toBe(false);
  watching.c.close();
});

// Catches: "You have no open trade." as the answer to "stop following" while a copy runs (beta walk, 1 Jan 2027), also while nobody can say whether one does.
it.each([false, true])('leads "stop following" to the copy that runs, and never says that nothing does (phone: %s)', (phone) => {
  const run = (id: string, state: 'running' | 'over' = 'running') =>
      ({ run: partial<AlsoRun>({ id, name: `Follows 0x${id}`, what: 'copy', coin: null, state, holds: [] }), most: null }) as AlsoIdea,
    say = createSay({
      markets: live([]),
      quotes: live({}),
      account: live(partial<Account>({})),
      positions: live([]),
      orders: live([]),
      holdings: live([]),
      watchlist: live([]),
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    } as never),
    open = (ideas: readonly AlsoIdea[], ideasRead: Also['ideasRead'] = 'all') =>
      boxOf('person', phone, {
        say,
        follow: partial<NonNullable<Plug['follow']>>({ copies: {} as never }),
        also: live(partial<Also>({ ideas, ideasRead, ended: [], orders: [], pays: [], unread: [], coming: false })),
      }),
    told = ({ c }: ReturnType<typeof boxOf>): string => JSON.stringify(c.read().rows.map((r) => [r.title, r.note, r.off]));
  const one = open([run('a')]);
  for (const line of [
    'stop following',
    'stop copying',
    'Stop following my trader',
    'stop copying this trader',
    'end my copy',
    'stop copy trading',
  ]) {
    one.c.type(line);
    expect(one.c.read().rows[0], line).toMatchObject({ id: 'place:copy:a', note: 'Follows 0xa' });
    expect(told(one), line).not.toContain('no open trade');
  }
  one.c.run(one.c.read().rows[0]!);
  expect(one.visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'follow', part: 'copy:a' });

  // Two of them: each stands there by its name.
  const two = open([run('a'), run('b')]);
  two.c.type('stop following');
  expect(two.c.read().rows.map((r) => r.id)).toEqual(['place:copy:a', 'place:copy:b']);
  for (const ideasRead of ['reading', 'unread'] as const) {
    const dark = open([], ideasRead);
    dark.c.type('stop following');
    expect(dark.c.read().rows[0], ideasRead).toMatchObject({ id: 'place:copies' });
    expect(told(dark), ideasRead).not.toContain('no open trade');
  }
  // Without one the same words lead to no copy.
  const none = open([]);
  none.c.type('stop following');
  expect(none.c.read().rows.some((r) => r.id.startsWith('place:cop'))).toBe(false);
});

// Catches: "stop everything" + Enter opening the stop of one trade while others go on by themselves, and Protected money that only its builder can find.
it.each([false, true])('leads "stop everything" and "protected money" there first, whatever is open (phone: %s)', (phone) => {
  const here = live(true),
    accounts = live<readonly unknown[]>([]),
    protectedPart = partial<NonNullable<Plug['protected']>>({ here, accounts: accounts as never }),
    trade = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '0.01',
      entry: '100000',
      mark: '100000',
      value: '1000',
      profit: '0',
      leverage: '2',
      stop: null,
      target: null,
      guardsRead: 'known',
      guards: [],
    }),
    btc = partial<Market>({
      id: 'BTC-PERP',
      base: 'BTC',
      name: 'Bitcoin',
      kind: 'perp',
      group: 'crypto',
      open: true,
      sizeStep: '0.00001',
      priceStep: () => '1',
    }),
    { c, visit, plug } = boxOf('person', phone, {
      lab: {} as never,
      alone: {} as never,
      markets: live([btc]),
      positions: live([trade]),
      nextDoor: live([{ name: 'lab' }]),
      protected: protectedPart,
    });
  for (const line of [
    'stop everything',
    'Stop everything!',
    'please stop everything now',
    'stop it all',
    'stop all',
    'kill switch',
    'turn everything off',
  ]) {
    c.type(line);
    const { rows } = c.read();
    expect(rows[0], line).toMatchObject({ id: 'place:alone' });
    expect(
      rows.filter((r) => r.id === 'place:alone'),
      line,
    ).toHaveLength(1);
    expect(asked(plug, line, understood(rows), rows[0]), line).toBeNull();
  }
  for (const line of ['protected money', 'Protect your money', 'protect my money', 'how do I protect my money?', 'protection']) {
    c.type(line);
    const { rows } = c.read();
    expect(rows[0], line).toMatchObject({ id: 'place:kept', title: 'Protected money' });
    expect(asked(plug, line, understood(rows), rows[0]), line).toBeNull();
  }
  c.run(c.read().rows[0]!);
  expect(visit.mock.calls.at(-1)?.[0]).toEqual({ room: 'account', part: 'kept:protect' });
  // The stop of one trade stays what it was.
  c.open();
  c.type('protect my btc');
  expect(c.read().rows[0]?.id).not.toBe('place:kept');
  for (const line of ['bot', 'my ideas', 'trading bot', 'let an idea trade', 'backtest']) {
    c.type(line);
    expect(c.read().rows[0], line).toMatchObject({ id: 'place:lab' });
  }
  c.close();
  // Switched off, nobody is led there.
  const off = boxOf('person', phone, {
    protected: partial<NonNullable<Plug['protected']>>({ here: live(false), accounts: accounts as never }),
  });
  off.c.type('protected money');
  expect(off.c.read().rows.some((r) => r.id === 'place:kept')).toBe(false);
  off.c.close();
});

// Catches: the product name gets an answer about trade stops or a trade form when that room cannot open.
it.each([false, true])('keeps Protected money distinct from protective stops while the room is unavailable (phone: %s)', (phone) => {
  let state: ReturnType<Live<boolean>['read']> = { is: 'known', value: false, at: 1 };
  const here: Live<boolean> = { read: () => state, watch: () => () => {} };
  const { c, visit, plug } = boxOf('person', phone, {
    protected: partial<NonNullable<Plug['protected']>>({ here, accounts: live([]) as never }),
  });
  for (const [now, title] of [
    [{ is: 'known', value: false, at: 1 }, 'Protected money isn’t available here.'],
    [{ is: 'loading' }, 'Checking whether Protected money is available…'],
    [{ is: 'old', value: true, at: 1 }, 'We can’t check right now whether Protected money is available.'],
    [{ is: 'unknown', why: 'unavailable' }, 'We can’t check right now whether Protected money is available.'],
  ] as const) {
    state = now;
    for (const phrase of ['protected money', 'Protect your money', 'how do I protect my money?', 'protected account']) {
      c.type(phrase);
      const { rows } = c.read();
      expect(rows[0], phrase).toMatchObject({ id: 'question', title, acts: [] });
      expect(asked(plug, phrase, understood(rows), rows[0])?.title).toBe(title);
      c.run(rows[0]);
      expect(visit).not.toHaveBeenCalled();
    }
  }
  c.type('protect my BTC');
  expect(c.read().rows.some((row) => row.title.includes('Protected money'))).toBe(false);
  state = { is: 'known', value: true, at: 2 };
  c.type('protected money');
  expect(c.read().rows[0]).toMatchObject({ id: 'place:kept' });
  c.close();
});

// Catches: a later room that Search doesn't know, offers while its service is off, or opens at the wrong address.
it.each([false, true])('finds a later room by what people call it, and the page with everything (phone: %s)', (phone) => {
  const room = {
      name: 'card',
      title: 'Card',
      called: ['my card', 'debit card'],
      also: 'visa tap spend',
      tells: 'Pay anywhere.',
      sign: 'card',
      under: 'pay',
    } as const,
    more = (rooms: Live<readonly (typeof room)[]>) => ({
      more: { rooms, goes: live([]), holds: live([]), part: () => Promise.reject(new Error('Search asked for a room')) },
    });
  const { c, visit } = boxOf('person', phone, more(live([room])));
  for (const words of ['card', 'debit card', 'visa']) {
    c.type(words);
    expect(c.read().rows.some((r) => r.id === 'place:my-card')).toBe(true);
  }
  c.type('debit card');
  expect(c.read().rows[0]).toMatchObject({ id: 'place:my-card', title: 'Card' });
  c.run(c.read().rows[0]);
  expect(visit.mock.calls.at(-1)![0]).toEqual({ room: 'more', part: 'card' });
  c.open();
  c.type('everything you can do');
  c.run(c.read().rows[0]);
  expect(visit.mock.calls.at(-1)![0]).toEqual({ room: 'more' });
  c.close();
  const off = boxOf('person', phone, more(live([])));
  off.c.type('debit card');
  expect(off.c.read().rows.some((r) => r.id === 'place:my-card')).toBe(false);
  off.c.close();
});

// Catches: "freeze everything" answered with "Everything you have", Card and Trading account, and no freeze (#21288).
it.each([false, true])(
  'puts the freeze first under the name of its own button, above the places that share a word with it (phone: %s)',
  (phone) => {
    const { c } = boxOf('person', phone, {
        person: partial<NonNullable<Plug['person']>>({
          me: live({ name: 'Nia', handle: 'nia', handleChanges: null, email: null, id: 'x' }) as never,
          security: live({ ways: [], lock: { is: 'open' }, idle: { seconds: 0 }, mailWord: null }) as never,
          standing: live({ is: 'open', limits: [] }) as never,
          devices: live({ list: [], waiting: [] }) as never,
          keys: live({ list: [] }) as never,
          traders: live([]),
          can: () => true,
          before: () => ({ takes: [], refused: null }),
        }),
      }),
      ids = (line: string) => {
        c.type(line);
        return c.read().rows.map((r) => r.id);
      };
    for (const line of ['freeze everything', 'freeze', 'freeze my account']) expect(ids(line)[0], line).toBe('do:freeze');
    for (const line of ['everything I have', 'everything you have', 'everything you can do', 'everything'])
      expect(ids(line), line).not.toContain('do:freeze');
    expect(ids('everything you have')[0]).toBe('place:worth');
    c.close();
  },
);

// Catches: "my real trades" answered with "You have no open trade", and an address that ends up in a link.
it.each([false, true])('leads to the trades of an address somewhere else (phone: %s)', (phone) => {
  const read = vi.fn(),
    { c, go, visit } = boxOf('person', phone, { real: partial<NonNullable<Plug['real']>>({ read }) }),
    address = `0x${'ab'.repeat(20)}`;
  for (const [typed, title] of [
    ['show me my real trades', 'My real trades'],
    ['my past trades', 'My real trades'],
    [address, 'What this address made and lost'],
  ] as const) {
    c.open();
    c.type(typed);
    // Of an address, looking at its account and bringing it here come first.
    const row = c.read().rows.find((r) => r.title === title);
    expect(c.read().rows.indexOf(row!), typed).toBe(typed === address ? 2 : 0);
    c.run(row);
    if (phone) expect(go.mock.calls.at(-1)![0]).toEqual({ k: 'activity' });
    else expect(visit.mock.calls.at(-1)![0]).toEqual({ room: 'desk', deskSearch: 'my real trades' });
  }
  expect(read.mock.calls).toEqual([[address]]);
  expect(JSON.stringify([go.mock.calls, visit.mock.calls])).not.toContain(address);
  c.close();
  const none = boxOf('person', phone, {});
  none.c.type('my real trades');
  expect(none.c.read().rows.some((r) => r.title === 'My real trades')).toBe(false);
  none.c.close();
});

// Catches: a rent that was told to Search answered with price alerts, the Pay room or last week's fees (#22187).
it.each([
  ['Home', false],
  ['the phone', true],
] as const)('leads to the form for a bill on %s, and never for a visitor', (_, phone) => {
  const bills = { ...live([]), set: vi.fn() } as never;
  for (const [typed, bill] of [
    ['note a bill', {}],
    ['add a bill', {}],
    ['remind me to pay rent 9500 on friday', { name: 'Rent', amount: '9500' }],
  ] as const) {
    const { c, visit, lead, plug } = boxOf('person', phone, { bills });
    c.type(typed);
    const row = c.read().rows[0]!;
    expect([row.title, c.read().rows.length], typed).toEqual(['Add a bill reminder', 1]);
    // Nothing else answers beside it, and only looking at it hands nothing over.
    expect([asked(plug, typed, understood(c.read().rows), row), lead(row), billAsked.read()], typed).toEqual([null, null, null]);
    c.run(row);
    expect(visit.mock.calls[0]?.[0], typed).toEqual({ room: 'money' });
    expect(billAsked.take(), typed).toMatchObject(bill);
  }
  const visitor = boxOf('visitor', phone, { bills });
  visitor.c.type('note a bill');
  expect(visitor.c.read().rows.map((r) => r.id)).not.toContain('bill');
});
it('sends nothing on for a sum that can be two amounts, and asks which', () => {
  const { c, visit } = boxOf('person', false, { bills: { ...live([]), set: vi.fn() } as never });
  c.type('remind me to pay rent 1.000 on friday');
  const row = c.read().rows[0]!;
  expect(row.off).toBe('Type 1 or 1000.');
  c.run(row);
  expect([visit.mock.calls.length, billAsked.read()]).toEqual([0, null]);
});

// Catches: Enter on "open" or "chain" leaving for TradingView, because half the letters of its name fitted (#23205).
it.each([true, false])('offers TradingView only to who types its name (phone: %s)', (phone) => {
  const btc = partial<Market>({ id: 'BTC-PERP', base: 'BTC', name: 'Bitcoin', quote: 'USDC', kind: 'perp', group: 'crypto', open: true }),
    { c } = boxOf('person', phone, { markets: live([btc]) }),
    offered = (text: string): number => {
      c.type(text);
      return c.read().rows.findIndex((r) => r.title === 'Open in TradingView');
    };
  for (const text of ['chain', 'open', 'opens', 'that', 'into', 'change', 'view', 'trading', 'chart'])
    expect([text, offered(text)]).toEqual([text, -1]);
  for (const text of ['tradingv', 'tradingview', 'open in tradingview', 'btc in trading view'])
    expect([text, offered(text)]).toEqual([text, 0]);
  c.close();
});
