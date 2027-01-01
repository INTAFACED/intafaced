// @vitest-environment happy-dom
/**
 * "None", "still being read" and "not known" are three answers. For every state of what goes on beside the account, no sentence is calmer than the truth:
 * "nothing is open", "you can go" and an amount somebody can lose are only said by an answer of now. TEST figures.
 */
import './ui/desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { alsoNow, alsoOf, walkBeside } from './base/also';
import { holdsNone } from './base/also-said';
import { Command } from './base/command';
import { morningOf } from './base/command/morning';
import type { Seen } from './base/command/rows';
import type { Account, Exit, Known, Live, Plug, Position, Quote } from './plug';
import type { AloneRun } from './plug/alone';
import type { Also } from './plug/also';
import type { WalletOrder } from './plug/from-wallet';
import type { Asset, Found, MarketsPart } from './plug/markets';
import type { Money } from './plug/money';
import type { NextDoor } from './plug/next-door';
import type { PayItem } from './plug/pay';
import type { Leaving, Walk } from './plug/waits';
import { aloneBut, aloneTitle, useAlone, useSafeNote } from './ui/columns/alone';
import { HouseIs, type House } from './ui/columns/kit';
import { Trades } from './ui/columns/mine';
import { asked } from './ui/glass/asked';
import { Door } from './ui/glass/door';
import { formsOf } from './ui/glass/stage-ask';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const w = vi.hoisted(() => {
  const box = <T,>(first: T) => {
    let now = first;
    return { read: () => now, watch: () => () => undefined, set: (next: T) => void (now = next) };
  };
  return { userId: box<string | null>('ann'), owner: box<{ address: string | null }>({ address: '0xann' }) };
});
vi.mock('./live/services', () => ({ userId: w.userId, owner: w.owner }));
const { createAlso, ownIdeas } = await import('./live/also');
const { asksIdeas } = await import('./live/money/ideas');

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  old = <T,>(value: T): Known<T> => ({ is: 'old', value, at: 1 }),
  live = <T,>(value: T): Live<T> => {
    const now = known(value);
    return { read: () => now, watch: () => () => undefined };
  },
  LOADING = { is: 'loading' } as const,
  UNKNOWN = { is: 'unknown', why: 'TEST' } as const;
const stop = { at: '1400', loss: '4' } as const,
  held = { side: 'long', size: '0.03', coin: 'BTC', stop } as const,
  bare = { ...held, stop: null };
const run = (some: Partial<AloneRun> = {}): AloneRun =>
  partial<AloneRun>({
    id: 'r1',
    name: 'TEST idea',
    coin: 'BTC',
    state: 'running',
    closing: false,
    leaving: false,
    needsThem: false,
    holds: [],
    limits: { open: '500', times: '1', day: '10', total: '20' },
    made: { today: '0', total: '0', worth: '500', at: 1 },
    ...some,
  });

describe('what a read says of their ideas', () => {
  type Read = { data: { runs: readonly object[] } | null; failure: { code?: string } | null; at: number };
  const says = (...runs: object[]): Read => ({ data: { runs }, failure: null, at: 1 }),
    one = { runId: 'r1', account: '0xIDEA', state: 'running', startedAt: null },
    COMES: Read = { data: null, failure: null, at: 0 },
    LOST: Read = { data: null, failure: { code: 'TEST' }, at: 0 };
  /** What the browser remembers, what the read of once a minute says, and what the page of the ideas says. */
  function theirs(
    before: readonly string[] | null,
    seldom: Read,
    runs: Known<readonly AloneRun[]>,
    more: { rooms?: Known<readonly NextDoor[]> } = {},
  ) {
    const user = `u${Math.random()}`;
    if (before) localStorage.setItem(`if.next.ideas-at.${user}`, JSON.stringify(before));
    w.userId.set(user);
    const list = { read: () => seldom, watch: () => () => undefined };
    asksIdeas({ list: () => list, result: () => list } as never);
    const alone = { runs: { read: () => runs, watch: () => () => undefined } },
      off = { here: live(false), items: live([]) };
    const also = createAlso({
      alone,
      fromWallet: off as never,
      pay: off as never,
      rooms: { read: () => more.rooms ?? known([]), watch: () => () => undefined },
    }).read();
    return { also: alsoNow(also), own: ownIdeas(alone).read() };
  }
  beforeEach(() => localStorage.clear());

  // Catches: "Nothing of yours is open" beside an idea that was started on the phone, because this browser remembered that there was none (main, 31 Dec 2026).
  it.each([
    ['has never answered', COMES, LOADING],
    ['failed', LOST, UNKNOWN],
    ['failed after it had said none', { ...says(), failure: { code: 'TEST' } }, UNKNOWN],
  ] as const)('is no "none" where the read %s, whatever this browser remembers', (_, seldom, runs) => {
    for (const before of [null, [], ['0xidea']]) {
      const { also, own } = theirs(before, seldom as Read, runs);
      expect(holdsNone(also), JSON.stringify(before)).toBe(false);
      expect(own.is).not.toBe('known');
      expect(walkBeside(partial<Walk>({ is: 'go', line: '' }), also)?.is).not.toBe('go');
    }
  });
  it('is "none" where the service says so now, and where no idea can trade here at all', () => {
    for (const seldom of [says(), { ...LOST, failure: { code: 'quant.live_disabled' } }])
      for (const before of [null, [], ['0xidea']]) {
        const { also, own } = theirs(before, seldom, UNKNOWN);
        expect(holdsNone(also)).toBe(true);
        expect(own).toMatchObject({ is: 'known', value: [] });
      }
  });
  it('asks for the ideas themselves as soon as one is there, and says when that is of before', () => {
    expect(theirs([], says(one), known([run({ holds: [held] })])).also.ideas).toHaveLength(1);
    expect(holdsNone(theirs([], says(one), old([])).also)).toBe(false);
  });
  it('doesn’t take a service for missing before anybody read which ones run', () => {
    expect(theirs([], says(), known([]), { rooms: LOADING }).also.coming).toBe(true);
    expect(theirs([], says(), known([]), { rooms: UNKNOWN }).also.unread.length).toBeGreaterThan(0);
    // Which part failed is said to somebody who had an idea. Whoever never had one is only told where it matters.
    expect(theirs([], LOST, UNKNOWN).also.ideasUnread).toBe(false);
    expect(theirs(['0xidea'], LOST, UNKNOWN).also.ideasUnread).toBe(true);
  });
});

interface State {
  readonly read: Known<Also>;
  /** Something of theirs is open, or may be. */
  readonly open: boolean;
  /** Nobody may tell them that they can go: it isn't known, nothing protects it, or something may still open. */
  readonly stay: boolean;
  /** No amount can be the most they lose. */
  readonly endless: boolean;
  /** So many dollars can go at least, so no smaller amount is said to be the most. */
  readonly least?: number;
}
const runs = (now: Known<readonly AloneRun[]>): Known<Also> => known(alsoOf({ runs: now })),
  of = (some: Partial<AloneRun>): Known<Also> => runs(known([run(some)])),
  dark = { open: true, stay: true, endless: true };
const NONE_NOW = of({ state: 'waiting' });
const STATES: readonly (readonly [string, State])[] = [
  ['all of it still loads', { read: LOADING, ...dark }],
  ['nothing of it can be read', { read: UNKNOWN, ...dark }],
  ['none, of before', { read: 'value' in NONE_NOW ? old(NONE_NOW.value) : NONE_NOW, ...dark }],
  ['their ideas still load', { read: runs(LOADING), ...dark }],
  ['their ideas can’t be read', { read: runs(UNKNOWN), ...dark }],
  ['no idea, of before', { read: runs(old([])), ...dark }],
  ['an idea, of before', { read: runs(old([run({ holds: [held] })])), ...dark }],
  [
    'their wallet’s orders still load',
    { read: known(alsoOf({ runs: known([]), orders: LOADING as Known<readonly WalletOrder[]> })), ...dark },
  ],
  ['their payments can’t be read', { read: known(alsoOf({ runs: known([]), pays: UNKNOWN as Known<readonly PayItem[]> })), ...dark }],
  ['one that trades, and what it holds isn’t known', { read: of({ holds: null }), ...dark }],
  ['one that is over, and what it holds isn’t known', { read: of({ state: 'over', holds: null }), ...dark }],
  ['one whose last order has no answer', { read: of({ state: 'over', leaving: true }), ...dark }],
  ['one that holds what nothing protects', { read: of({ holds: [bare] }), ...dark }],
  ['one that is over and still holds what nothing protects', { read: of({ state: 'over', holds: [held, bare] }), ...dark }],
  ['one that trades and holds something', { read: of({ holds: [held] }), open: true, stay: false, endless: false }],
  [
    'one that reached its limit and still holds something',
    { read: of({ holds: [held], made: { today: '-12', total: '-12', worth: '488', at: 1 } }), open: true, stay: false, endless: false },
  ],
  [
    'one that won today, and can lose that again',
    {
      read: of({ holds: [held], made: { today: '7', total: '7', worth: '507', at: 1 } }),
      open: true,
      stay: false,
      endless: false,
      least: 17,
    },
  ],
  ['one of which nobody knows what it made', { read: of({ holds: [held], made: null }), open: true, stay: false, endless: true }],
  ['one that was stopped and keeps its trade', { read: of({ state: 'over', holds: [held] }), open: true, stay: false, endless: false }],
  ['one that still closes', { read: of({ state: 'over', closing: true, holds: [held] }), open: true, stay: false, endless: false }],
  [
    'one that only their wallet can close',
    { read: of({ state: 'over', needsThem: true, holds: [held] }), open: true, stay: false, endless: false },
  ],
];
const GO: Walk = { is: 'go', words: 'You can go', line: 'Nothing is open. You can go.', fix: null },
  trade = partial<Position>({
    market: 'ETH-PERP',
    side: 'long',
    size: '1',
    mark: '50000',
    entry: '50000',
    value: '50000',
    profit: '0',
    margin: '10000',
    leverage: '5',
    marginMode: 'cross',
    liquidation: '100',
    room: '0.99',
    stop: partial<Exit>({ orderId: 's', trigger: '49000', result: null, open: null, ahead: '-1001', covers: '1' }),
    target: null,
    guardsRead: 'known',
  });
/** Everything else about the account is read, and speaks against nothing. */
function plugOf(also: Known<Also>, positions: readonly Position[] = []): Plug {
  const walk = walkBeside(positions.length ? { ...GO, line: 'Every trade has its stop.' } : GO, alsoNow(also)),
    leaving = live(
      partial<Leaving>({ words: 'TEST.', stays: { stops: 0, targets: 0, orders: 0 }, bare: [], fix: null, ...(walk ? { walk } : {}) }),
    ),
    asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'], about: null });
  return partial<Plug>({
    mode: 'test',
    also: { read: () => also, watch: () => () => undefined },
    markets: live([]),
    positions: live(positions),
    orders: live([]),
    trades: live([]),
    dangers: live([]),
    holdings: live([]),
    owned: live([]),
    holds: live([]),
    quotes: live({}),
    quote: () => live(partial<Quote>({ mark: '50000', change24h: null })),
    watchlist: { ...live([]), set: () => undefined },
    account: live(partial<Account>({ equity: '100', free: '100' })),
    who: live({ as: 'person', name: 'ann', blocked: null } as never),
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null), worstDay: live({ 'ETH-PERP': { down: '0.2', up: '0.1' } }) }),
    leaving,
    walkAway: leaving,
    money: partial<Money>({ moves: live([]), gaps: live([]), people: live([]), places: live([]), ways: live([]) }),
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
    change: () => ({ read: () => LOADING, watch: () => () => undefined }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }) as never,
    daily: partial<MarketsPart>({
      find: (name: string) => (/^(btc|bitcoin)$/i.test(name) ? [partial<Found>({ asset })] : []),
      asset: () => live(asset),
      assets: live([asset]),
      alerts: live(partial({ list: [] })) as never,
      lists: live([]) as never,
      inbox: live([]) as never,
    }),
  });
}
const GLASS = [
  'what do i have open',
  'can i walk away',
  'how much can i lose',
  'how much can i lose on btc',
  'my liquidation',
  'when is the next funding',
  'what is my leverage',
  'what needs me',
  'my open trades',
  'show my open positions',
  'my losing trades',
  'my winning trades',
  'my worst trade',
  'my pnl',
  'how are my trades doing',
] as const;
const LINE = [
  'am i safe',
  'do all my trades have a stop',
  'which trade is in trouble',
  'how close am i to liquidation',
  'can i go to sleep',
] as const;
function Home({ plug, trades }: { plug: Plug; trades: boolean }): string {
  const walk = useAlone(plug, trades),
    safe = useSafeNote(plug);
  return `${aloneTitle(trades, walk, safe)}: ${safe.words}${aloneBut(walk)}`;
}
/** What every place answers about this account. */
function everywhere(also: Known<Also>, positions: readonly Position[] = []): Record<string, string> {
  const out: Record<string, string> = {},
    plug = plugOf(also, positions);
  for (const words of GLASS) {
    const said = asked(plug, words, false);
    out[words] = [said?.title, ...(said?.lines ?? []).map((l) => `${l.words} ${l.text}`), ...(said?.topic?.text ?? []), said?.foot]
      .filter(Boolean)
      .join(' | ');
  }
  for (const words of LINE) {
    const box = new Command(plug, { here: () => 'BTC-PERP', open: () => undefined, prepareStop: () => undefined } as never);
    box.open(words);
    out[`${words}?`] = box.read().rows[0]?.title ?? '';
    box.close();
  }
  const [form] = formsOf(plug, 'close btc');
  out['close btc'] = `${form?.title ?? ''} | ${form?.note ?? ''}`;
  const card = document.createElement('div'),
    root = createRoot(card);
  act(() => root.render(<Home plug={plug} trades={positions.length > 0} />));
  out['Home'] = card.textContent ?? '';
  act(() => root.unmount());
  const other = createRoot(card);
  const shows = (what: JSX.Element): string => {
    act(() => other.render(<HouseIs.Provider value={partial<House>({ plug })}>{what}</HouseIs.Provider>));
    return card.textContent ?? '';
  };
  out['the list of trades'] = shows(<Trades />);
  shows(<Door plug={plug} go={() => undefined} near={() => undefined} />);
  act(() => card.querySelector('button')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
  out['the way to the desk'] = card.textContent ?? '';
  act(() => other.unmount());
  const morning = morningOf(partial<Seen>({ plug, here: null, now: () => 1, places: () => [], volume: new Map() }), []).lines[0];
  out['the morning'] = [morning?.title, morning?.note].join(' | ');
  return out;
}
const NONE =
    /Nothing of yours is open|You have no (?:losing|winning) trade(?! of your own)|No trade is open|No open trades$|Nothing is invested|Nothing is open|You have no open trades?(?: or orders)?(?!s| or| of your own)|nothing can be liquidated/i,
  LEAVE = /You can go|No action pending|No pending tasks|No other tasks|Nothing (?:of yours )?needs you now|Only what your auto|^Yes\b/,
  AMOUNT = /can lose about \$([\d.,]+)(?!.*(?:without (?:your|what)|not counted|isn’t known))/i;

describe.each([
  ['with no trade of their own', []],
  ['beside a trade of their own', [trade]],
] as const)('%s', (_, positions) => {
  it.each(STATES)('says nothing calmer than the truth: %s', (__, { read, open, stay, endless, least = 0 }) => {
    const calm = Object.entries(everywhere(read, positions)).filter(
      ([, words]) =>
        words === '' ||
        (open && !positions.length && NONE.test(words)) ||
        (stay && LEAVE.test(words)) ||
        (endless && AMOUNT.test(words)) ||
        Number(AMOUNT.exec(words)?.[1]?.replaceAll(',', '') ?? Infinity) < least,
    );
    expect(calm).toEqual([]);
  });
});
// So that the law above isn't kept by saying nothing: each of these is said where it is true.
it('says each of them where it is so', () => {
  const said = everywhere(NONE_NOW);
  expect(said).toMatchObject({
    'what do i have open': expect.stringContaining('Nothing of yours is open'),
    'can i walk away': expect.stringContaining('You can go'),
    'how much can i lose': expect.stringContaining('You have no open trade that can lose'),
    'my liquidation': expect.stringContaining('nothing can be liquidated'),
    'what needs me': expect.stringContaining('Nothing of yours needs you now'),
    'close btc': expect.stringContaining('You have no open trade in Bitcoin'),
    'am i safe?': 'Yes. Nothing is invested now, so price drops can’t lower your dollars.',
    'do all my trades have a stop?': 'You have no open trades.',
    'which trade is in trouble?': 'You have no open trades.',
    'how close am i to liquidation?': 'You have no open trades.',
    Home: 'No pending tasks: ',
    'my open trades': 'You have no open trade',
    'my losing trades': 'You have no losing trade',
    'the list of trades': expect.stringContaining('No trade is open.'),
    'the way to the desk': expect.stringMatching(/No open trades$/),
    'the morning': 'Nothing is open from before | ',
  });
  // Catches: "You have no open trade" beside an idea that holds one, and while nobody can say whether one does (beta, 1 Jan 2027).
  const beside = everywhere(of({ holds: [held] }));
  expect(beside['my open trades']).toBe('You have no open trade of your own | Your idea on BTC holds 0.03 BTC long');
  expect(beside['the list of trades']).toContain('No trade of your own is open. Your idea holds 0.03 BTC bought.');
  expect(everywhere(runs(UNKNOWN))['my open trades']).toBe(
    'You have no open trade of your own | What your ideas trade can’t be read right now.',
  );
  expect(everywhere(of({ holds: [held] }))['how much can i lose']).toMatch(/^From now, your idea can lose about \$10\.00 today/);
  expect(everywhere(NONE_NOW, [trade])['Home']).toContain('No action pending');
});
