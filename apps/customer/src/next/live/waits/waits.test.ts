import { WAIT_ANSWERED, WAIT_MOVED, type WaitDraft, type WaitPlan } from '@intafaced/contracts/alert-wait';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Watch } from '@intafaced/contracts/alert-watch';
import type { PriceAlert } from '../../../features/notifications/screen/notify-api';
import type { Draft, Known, Market, Outcome, Preview, Refused, Reviewed, Side } from '../../plug';
import type { Wait } from '../../plug/waits';
import { dec, str, times } from '../../../data/decimal';
import { exchange } from '../orders/exchange.testkit';
import { waitScope, whileAway } from '../../base/waits';
import { mul, ONE, parse } from '../say/seen';
import type { Answer, Store } from '../store';
import { createWaits, type WaitsDeps } from './index';
import type { Held } from './plan';
import { toAsk } from './keep';
import { readThen, readWait } from './read';

const T0 = Date.parse('2026-12-13T10:20:00.000Z');
const HOUR = 3_600_000;
const MINE = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const PRICES = { 'BTC-PERP': '46000', 'ETH-PERP': '1470', 'ETH-USDC': '1470', 'HYPE-USDC': '64' } as const;
const markets: Market[] = Object.keys(PRICES).map((id) => ({
  id,
  base: id.split('-')[0]!,
  quote: 'USDC',
  name: null,
  kind: id.endsWith('-PERP') ? 'perp' : 'spot',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: id.endsWith('-PERP') ? 40 : null,
  sizeStep: '0.00001',
  priceStep: () => (id === 'BTC-PERP' ? '1' : '0.1'),
  minValue: '10',
}));
const long = (size: string): Held => ({ market: 'BTC-PERP', side: 'long', size });
const accepted: Outcome = { result: 'accepted', filled: '0.125', price: '43990', orders: ['0x1'], protected: true };
const at = (ms: number) => new Date(ms).toISOString();

const closes = (share: string, held: readonly Held[] | null): string | null =>
  held?.[0] ? str(times(dec(share)!, dec(held[0].size)!)) : null;

let people = 0;
/** Our service with its rows, and as many pages of the app as a test wants. Every request it gets is written down. */
function world() {
  const state = {
    rows: [] as PriceAlert[],
    asked: [] as (readonly [string, unknown])[],
    /** Which calls get no answer, and which the service turns down. */
    dead: new Set<string>(),
    /** What the service does, and whose answer never arrives. */
    lost: null as 'opened' | 'not_sent' | null,
    /** The service has given an order away, and its answer is still on the way. */
    onTheWay: null as Promise<void> | null,
    /** After a lost answer nothing reaches the service any more. */
    cut: false,
    turns: null as string | null,
    owner: MINE as string | null,
    user: `u${(people += 1)}` as string | null,
    terms: { lev: 5n * ONE, mode: 'cross' } as { lev: bigint; mode: 'cross' | 'isolated' } | null,
    usual: undefined as { lev: bigint; mode: 'cross' | 'isolated' } | undefined,
    held: [long('0.25')] as readonly Held[] | null,
    /** What is held was read a while ago, and is being asked for again. */
    old: false,
    /** What the exchange says when a review asks it, where the list still shows something older. */
    exchange: null as readonly Held[] | null,
    target: null as string | null,
    /** As the engine: a close is an amount, by what the exchange holds now. */
    review: (draft: Draft): Reviewed | Refused =>
      ({
        id: 'r',
        draft,
        words: '',
        until: 0,
        preview: { size: draft.do === 'close' ? closes(draft.share, state.exchange ?? state.held) : null } as Preview,
      }) as Reviewed,
    reviews: 0,
    outcome: accepted,
    /** Prices that are others by now. */
    moved: {} as Record<string, string>,
    sent: [] as Draft[],
  };
  const change = (id: string, to: (row: PriceAlert & { wait: NonNullable<PriceAlert['wait']> }) => Partial<PriceAlert>) => {
    state.rows = state.rows.map((row) => (row.id === id && row.wait ? { ...row, ...to({ ...row, wait: row.wait }) } : row));
  };
  const call = async (record: { path: string }, input: unknown) => {
    const path = record.path.replace('notify.', '');
    state.asked.push([path, input]);
    if (state.dead.has(path)) return { ok: false, reason: 'unreachable', message: 'No answer.' };
    if (state.turns) return { ok: false, reason: 'error', status: 412, message: state.turns };
    const { id, answer, by = null } = input as { id: string; answer: 'opened' | 'passed' | 'not_sent'; by?: string };
    switch (path) {
      case 'alerts':
        return { ok: true, data: { items: state.rows, evaluation: { markSource: 'live', canFire: true, code: null } } };
      case 'createWait': {
        const wait = input as { symbol: string; direction?: 'above' | 'below'; targetPrice?: string; watch?: Watch; wait: WaitDraft };
        const row: PriceAlert = {
          id: `w${state.rows.length + 1}`,
          userId: state.user!,
          marketId: wait.symbol,
          market: { kind: 'venue', symbol: wait.symbol },
          kind: wait.watch ? 'watch' : 'price',
          direction: wait.direction ?? 'above',
          targetPrice: wait.targetPrice ?? '1470',
          ...(wait.watch ? { watch: wait.watch } : {}),
          status: 'active',
          firedAt: null,
          createdAt: at(Date.now()),
          updatedAt: at(Date.now()),
          checkedAt: at(Date.now()),
          expiresAt: at(Date.now() + 72 * HOUR),
          wait: wait.wait,
        };
        state.rows = [...state.rows, row];
        return { ok: true, data: { alert: row } };
      }
      // As the service: the first answer stays, only its own try may ask again, and only that one gives it back.
      case 'answerWait': {
        const had = state.rows.find((row) => row.id === id)?.wait;
        if (!had) return { ok: false, reason: 'error', status: 404, message: 'alert.not_found' };
        if (answer === 'opened' && had.moved) return { ok: false, reason: 'error', status: 409, message: WAIT_MOVED };
        const its = had.answer === 'opened' && had.by === by && by !== null;
        if (answer === 'not_sent') {
          if (its) change(id, ({ wait: { answer: _answer, by: _by, ...wait } }) => ({ wait }));
        } else if (!had.answer) change(id, ({ wait }) => ({ wait: { ...wait, answer, by } }));
        else if (answer === 'opened' && !its) return { ok: false, reason: 'error', status: 409, message: WAIT_ANSWERED };
        if (state.lost === answer) {
          if (state.cut) state.dead.add(path);
          return { ok: false, reason: 'unreachable', message: 'No answer.' };
        }
        const reply = { ok: true, data: { alert: state.rows.find((row) => row.id === id) } };
        if (answer === 'opened' && its === false) await state.onTheWay;
        return reply;
      }
      default:
        state.rows = state.rows.filter((row) => row.id !== id);
        return { ok: true, data: { deleted: true } };
    }
  };
  const store = <T>(read: () => T): Store<T> => ({ read, watch: () => () => undefined });
  const amount = (one: string) => parse(one);
  const page = (over: Partial<WaitsDeps> = {}) =>
    createWaits({
      api: () => ({ call }) as never,
      venue: () => ({}) as never,
      userId: () => state.user,
      owner: () => state.owner,
      whose: () => `${state.user}:${state.owner}`,
      kept: store((): Answer<readonly PriceAlert[]> =>
        state.dead.has('alerts')
          ? { missing: 'unread', why: 'What waits can’t be read right now.' }
          : { value: state.rows, at: Date.now() },
      ),
      again: () => undefined,
      seen: () => ({
        mine: {
          pos: (state.held ?? []).map(({ market, side, size }) => ({
            market,
            dir: side === 'long' ? 1 : -1,
            size: amount(size),
            cost: mul(amount(size), amount('45000')),
            lev: 5n * ONE,
            iso: null,
            stop: null,
            target: state.target === null ? null : ({ price: amount(state.target) } as never),
          })),
          unread: state.held === null,
          old: state.old,
          coins: [],
          orders: [],
          watch: [],
          setting: () => state.terms,
          ...(state.usual ? { usual: () => state.usual! } : {}),
          lastRisk: null,
          money: { equity: amount('10000'), free: () => amount('10000') },
        },
        look: {
          market: (id) => markets.find((one) => one.id === id) ?? null,
          mark: (id) => amount(state.moved[id] ?? PRICES[id as keyof typeof PRICES]),
          best: (id) => ({ bid: amount(PRICES[id as keyof typeof PRICES]), ask: amount(PRICES[id as keyof typeof PRICES]) }),
        },
        all: markets,
      }),
      read: readWait,
      readThen,
      toAsk,
      positions: store((): Known<readonly Held[]> =>
        state.held ? { is: state.old ? 'old' : 'known', value: state.held, at: Date.now() } : { is: 'unknown', why: '' },
      ),
      holds: () => state.exchange ?? state.held ?? undefined,
      preview: () => ({ problems: [] }) as never,
      previewAt: () => ({ problems: [] }) as never,
      review: async (draft) => {
        state.reviews += 1;
        return state.review(draft);
      },
      // As the engine: what has to come first may still stop it.
      send: async (reviewed, first, leaves) => {
        const not = await first?.();
        if (not) return { result: 'refused', code: not.refused, words: not.words };
        leaves?.({ by: 'answer', key: 'k1' });
        state.sent.push(reviewed.draft);
        return state.outcome;
      },
      alerts: {
        make: async (ask) => {
          state.asked.push(['alert', ask]);
          return { id: 'a1' };
        },
        remove: async () => ({ done: true }),
      },
      from: [],
      ...over,
    });
  /** The price got there: the service asks. */
  const happens = (id = 'w1', late = false) =>
    change(id, ({ wait }) => ({
      status: 'fired',
      wait: {
        ...wait,
        fired: { price: '43990', at: at(Date.now()), late: late ? { from: at(Date.now() - HOUR), to: at(Date.now()) } : null },
      },
    }));
  /** The same person in another browser, which keeps a list of its own. */
  const device = (over: Partial<WaitsDeps> = {}) => page({ userId: () => `${state.user} on another device`, ...over });
  /** We trade on another exchange now. */
  const moves = (id = 'w1') => change(id, ({ wait }) => ({ status: 'expired', wait: { ...wait, moved: at(Date.now()) } }));
  return { state, call, page, device, happens, moves };
}
type Page = ReturnType<ReturnType<typeof world>['page']>;
const listed = (page: Page): readonly Wait[] => {
  const now = page.waits.read();
  if (now.is !== 'known') throw new Error(now.is);
  return now.value;
};
const typed = (page: Page, line: string) => {
  const ask = page.waits.look(line, 'BTC-PERP')?.ask;
  if (!ask) throw new Error(page.waits.look(line, 'BTC-PERP')?.problem ?? 'not a waiting order');
  return page.waits.make(ask);
};
const HALF = 'if btc closes the hour below 44k, close half';
/** The review of the one that asks. */
async function read(page: Page): Promise<Reviewed> {
  const made = await page.review(listed(page)[0]!.draft!);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
const asks = (path: string, all: readonly (readonly [string, unknown])[]) =>
  all.filter(([name]) => name === path).map(([, input]) => input);

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  // the app's own calls tell the page that something waits
  vi.stubGlobal('window', new EventTarget());
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

describe('what the service is asked to keep', () => {
  it('distinguishes the order size from the position result and partial stop coverage', () => {
    const added = { effect: 'adds' as const, stops: { covers: '0.9371', of: '0.9371' } };
    expect(waitScope(added, 'ETH', 'stop')).toBe('Whole ETH position');
    expect(waitScope(added, 'ETH', 'target')).toBe('Whole ETH position');
    expect(waitScope({ ...added, stops: { covers: '0.6247', of: '0.9371' } }, 'ETH', 'stop')).toBe('Covered ETH size');
    expect(waitScope({ effect: 'opens' }, 'ETH', 'stop')).toBe('');
    const { page } = world();
    const previewAt = () => ({ problems: [], effect: 'adds', size: '0.1', price: '47000', ownIfStop: null, ifStop: '-531.6' }) as never;
    expect(page({ previewAt }).waits.look('if btc rises to 47k, long btc 0.1 stop 46500', 'BTC-PERP')?.effect).toBe(
      '0.1 BTC at 47,000. Loss at stop unknown.',
    );
  });

  // Catches: the loss of the whole position said as if it were that of an order that brings no stop.
  it('says of an order without a stop that it has none, also when the position it adds to has one', () => {
    const previewAt = () =>
      ({ problems: [], size: '0.1', price: '47000', ifStop: '-531.6', stops: { covers: '0.25', of: '0.35' } }) as never;
    const { page } = world();
    expect(page({ previewAt }).waits.look('if btc rises to 47k, long btc 0.1 no stop', 'BTC-PERP')?.effect).toBe(
      '0.1 BTC at 47,000. No stop loss.',
    );
  });

  // Catches: a trade that is kept to wait without a word of its leverage, while the ticket beside it shows another.
  it('says before it is kept which leverage a new trade goes out with', () => {
    const { state, page } = world();
    const says = (line: string) => whileAway(page().waits.look(line, 'BTC-PERP')!);
    const open = 'if btc rises to 47k, long btc 0.1 stop 46500';
    state.terms = { lev: 20n * ONE, mode: 'isolated' };
    expect(says(open)).toContain('Currently 5× cross.');
    expect(says('if btc drops to 44k, close half')).not.toContain('leverage');
    state.held = [];
    expect(says(open)).toContain('Ticket leverage applies at submission. Currently 20× isolated.');
    // A fresh market is set to its highest at the exchange, and the ticket beside it says 1×: that is what goes out.
    state.usual = { lev: ONE, mode: 'cross' };
    expect(says(open)).toContain('Currently 1× cross.');
    state.usual = undefined;
    expect(says(open)).toContain('Orders require your confirmation.');
    state.old = true;
    expect(says(open)).toContain('Current leverage unavailable.');
    state.old = false;
    state.terms = null;
    expect(says(open)).toContain('Current leverage unavailable.');
  });

  // Catches: "Makes 189.24" for a close at 60,000 while the price stood at 50,000, and a stop over the market it would buy at.
  it.each([
    ['if btc drops by $1000, close half', 'BTC falls to 45,000'],
    ['if btc drops $1000, close half', 'BTC falls to 45,000'],
    ['if btc drops 1k close half', 'BTC falls to 45,000'],
    ['close half btc if it rises by 1500', 'BTC rises to 47,500'],
    ['if btc drops by 20000, close half', 'BTC falls to 26,000'],
    ['if btc drops to 20000, close half', 'BTC falls to 20,000'],
    ['if btc drops 44000, close half', 'BTC falls to 44,000'],
    ['if btc goes down to 44k, close half', 'BTC falls to 44,000'],
    ['if btc drops 5%, close half', 'BTC falls to 43,700'],
  ])('takes a fall by an amount as an amount, and a fall to a price as a price: %s', (line, words) => {
    expect(world().page().waits.look(line, 'BTC-PERP')).toMatchObject({ words, problem: null });
  });

  // Catches: European decimal commas ("20,50", "0,5") misread or inflated 100x in waiting-order trigger prices, while keeping US thousands ("1,200.50");
  // condition regex and comma stripping accept strings without type errors and existing cases only test dot decimals.
  it.each([
    ['if eth drops by 20,50, long eth $500 stop 2%', 'ETH falls to 1,449.5', '1449.5'],
    ['if btc drops 0,5%, close half', 'BTC falls to 45,770', '45770'],
    ['if eth falls to 1,200.50, long eth $500 stop 2%', 'ETH falls to 1,200.5', '1200.5'],
    ['if eth falls to 1.234,50, long eth $500 stop 2%', 'ETH falls to 1,234.5', '1234.5'],
  ])('reads decimal commas and US thousands in wait prices: %s', (line, words, price) => {
    expect(world().page().waits.look(line, 'BTC-PERP')).toMatchObject({
      words,
      when: { price },
      problem: null,
    });
  });

  // Catches: an order that waits with a risk of $1, or with none of it asked, where a thousand may be meant (#20693). Its price stays what it says.
  it('keeps no order that waits with a dollar amount that can be two', () => {
    const { waits } = world().page();
    for (const act of ['long btc risk 1.000 stop 2%', 'buy btc with $1.000 stop 2%'])
      expect(waits.look(`if btc falls to 44.000k, ${act}`, 'BTC-PERP'), act).toMatchObject({ ask: null, problem: 'Type 1 or 1000.' });
    expect(waits.look('if btc falls to 44.000k, long btc risk 1000 stop 2%', 'BTC-PERP')).toMatchObject({
      words: 'BTC falls to 44,000',
      problem: null,
    });
  });

  // Catches: part of an open trade closed by a sentence that opens a new one, because the end of it says "if it drops" (seen on 31 Dec 2026).
  it('keeps nothing waiting for a trade that opens now and says where it ends', () => {
    const { waits } = world().page();
    for (const line of [
      'put 200 bucks on btc going up and get me out if it drops 3 percent',
      'bet 200 dollars on btc going down, get me out if it goes above 48000',
      'buy 200 dollars of btc and sell when it hits 50000',
    ])
      expect(waits.look(line, 'BTC-PERP'), line).toBeNull();
    expect(waits.look('close half my btc if it drops to 44000', 'BTC-PERP')?.problem).toBeNull();
  });

  it('asks when a number could be the price as well as the distance', () => {
    expect(world().page().waits.look('if btc drops 20000, close half', 'BTC-PERP')).toMatchObject({
      ask: null,
      problem: 'To 20,000, or by 20,000?',
      next: ['if btc drops by 20000, close half', 'if btc drops to 20000, close half'],
    });
    expect(world().page().waits.look('if btc drops by 50000, close half', 'BTC-PERP')).toMatchObject({ ask: null });
  });

  it('works out a candle’s close at the price now when that is past the line already, and at the line when it isn’t', async () => {
    const { state, page } = world();
    const at: string[] = [];
    const tab = page({
      previewAt: (_draft, _market, price) => {
        at.push(price);
        return { problems: [] } as never;
      },
    });
    // the price is 46,000: 2 % under it is 45,080, where 2 % under the line would be 49,000
    await typed(tab, 'if btc closes the hour below 50k, long btc $500 stop 2%');
    expect(state.rows[0]!.wait!.plan).toEqual({ do: 'order', symbol: 'BTC-PERP', side: 'buy', value: '500', stop: '45080' });
    await typed(tab, 'if btc closes the hour above 42k, close half');
    listed(tab);
    expect(new Set(at)).toEqual(new Set(['46000']));
    at.length = 0;
    state.rows = [];
    await typed(tab, HALF);
    listed(tab);
    expect(new Set(at)).toEqual(new Set(['44000']));
  });

  // Catches: "Your target comes first" said of a price that is never crossed on the way.
  // Catches: a side, a price, a stop or a size that is not the one that was typed.
  it.each<[string, { direction: string; targetPrice: string; frame: string | null; plan: WaitPlan; held: string | null }]>([
    [
      HALF,
      {
        direction: 'below',
        targetPrice: '44000',
        frame: '1h',
        plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
        held: '0.25',
      },
    ],
    [
      'if btc closes the day above 47k, btc stop 46500',
      {
        direction: 'above',
        targetPrice: '47000',
        frame: '1d',
        plan: { do: 'stop', symbol: 'BTC-PERP', side: 'long', price: '46500' },
        held: '0.25',
      },
    ],
    [
      // the stop is 2 % under the price it waits for: 1500 − 30
      'if eth rises to 1500, long eth $500 stop 2%',
      {
        direction: 'above',
        targetPrice: '1500',
        frame: null,
        plan: { do: 'order', symbol: 'ETH-PERP', side: 'buy', value: '500', stop: '1470' },
        held: null,
      },
    ],
    [
      // two times the distance of the stop, from the price it waits for: 1400 + 2 × (1400 − 1372)
      'if eth falls to 1400, long eth risk 200 stop 1372 target 2r',
      {
        direction: 'below',
        targetPrice: '1400',
        frame: null,
        plan: { do: 'order', symbol: 'ETH-PERP', side: 'buy', risk: '200', stop: '1372', target: '1456' },
        held: null,
      },
    ],
  ])('%s', async (line, { frame, plan, held, ...rest }) => {
    const { state, page } = world();
    expect(await typed(page(), line)).toEqual({ id: 'w1' });
    expect(asks('createWait', state.asked)).toEqual([
      { ...rest, symbol: plan.symbol, wait: { sentence: line, frame, plan, owner: MINE, held } },
    ]);
  });

  // Catches: a part of the order left out in silence because the service has no place for it.
  it.each<[string, Draft, RegExp]>([
    ['a part that is no whole percent', { do: 'close', market: 'BTC-PERP', share: '0.125', kind: 'market' }, /whole number of percent/],
    [
      'a close that also moves the stop',
      { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: 'entry' },
      /does one thing/,
    ],
    ['a close at a price', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'limit', price: '44000' }, /at the market/],
    ['a stop at the entry', { do: 'protect', market: 'BTC-PERP', stop: 'entry', target: 'keep' }, /Name the price/],
    ['a target', { do: 'protect', market: 'BTC-PERP', stop: 'keep', target: '50000' }, /only a stop/],
    ['a stop taken away', { do: 'protect', market: 'BTC-PERP', stop: 'none', target: 'keep' }, /only a stop/],
    ['a flip', { do: 'flip', market: 'BTC-PERP' }, /Only a close, a stop or a new trade/],
    ['closing everything', { do: 'close all' }, /Only a close, a stop or a new trade/],
    [
      'a trade with its own leverage',
      {
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        leverage: '10',
        stop: '43000',
        target: 'none',
      },
      /leverage/,
    ],
    [
      'a coin that is no future',
      {
        do: 'open',
        market: 'HYPE-USDC',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      },
      /Only futures/,
    ],
    ['a position that isn’t there', { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' }, /no position/],
  ])('refuses %s in words', async (_what, draft, words) => {
    const { state, page } = world();
    const answer = await page().waits.make({
      line: 'if …',
      market: 'BTC-PERP',
      when: { is: 'touch', way: 'down', price: '44000' },
      draft,
    });
    expect(answer).toMatchObject({ refused: expect.stringMatching(/^next\.wait_/), words: expect.stringMatching(words) });
    expect(state.asked).toEqual([]);
  });

  it.each<[string, (state: ReturnType<typeof world>['state']) => void, RegExp]>([
    ['nobody is signed in', (state) => (state.user = null), /Sign in/],
    ['no wallet is connected', (state) => (state.owner = null), /Connect your trading wallet/],
    ['the positions can’t be read', (state) => (state.held = null), /still being read/],
  ])('keeps nothing when %s', async (_what, change, words) => {
    const { state, page } = world();
    const tab = page();
    const { ask } = tab.waits.look(HALF, null)!;
    change(state);
    expect(await tab.waits.make(ask!)).toMatchObject({ words: expect.stringMatching(words) });
    expect(state.asked).toEqual([]);
  });

  // Catches: an order that goes out without the one review.
  it('never lets one go out by itself', async () => {
    const { state, page } = world();
    const tab = page();
    const seen = tab.waits.look(HALF, null)!;
    expect(seen.leaves).toBe(false);
    expect(await tab.waits.make(seen.ask!, 'send')).toMatchObject({ refused: 'next.wait_mode' });
    await typed(tab, HALF);
    expect(await tab.waits.change('w1', { mode: 'send' })).toMatchObject({ refused: 'next.wait_mode' });
    expect(asks('createWait', state.asked)).toHaveLength(1);
  });

  // Catches: two presses, or the same line typed again, that ask twice about one thing.
  it('waits once for the same thing', async () => {
    const { state, page } = world();
    const tab = page();
    expect(await Promise.all([typed(tab, HALF), typed(tab, HALF)])).toEqual([{ id: 'w1' }, { id: 'w1' }]);
    expect(await typed(page(), HALF)).toMatchObject({ refused: 'next.wait_same' });
    expect(asks('createWait', state.asked)).toHaveLength(1);
  });

  // Catches: "nothing waits" said about one that may have been kept.
  it('doesn’t claim that nothing waits when no answer came', async () => {
    const { state, page } = world();
    state.dead.add('createWait');
    expect(await typed(page(), HALF)).toMatchObject({ refused: 'next.wait_unanswered', words: expect.stringMatching(/may be waiting/) });
    state.dead.clear();
    state.turns = 'alert.quota_reached: at most 20 active alerts';
    expect(await typed(page(), HALF)).toMatchObject({ refused: 'next.wait_many' });
  });
});

describe('an order that waits for a condition', () => {
  const RSI = 'if eth rsi goes below 30 on 1h, buy $500 stop 2%';

  it.each([
    [RSI, 'ETH RSI 14 goes below 30 on the 1h close', 'long ETH, 500 USDC, stop 2% away'],
    [
      'buy eth $500 stop 2% target 4% if the 4h rsi closes below 30',
      'ETH RSI 14 goes below 30 on the 4h close',
      'long ETH, 500 USDC, stop 2% away, target 4% away',
    ],
    ['if btc closes below the 200 ema on 4h, close half', 'BTC price goes below EMA 200 on the 4h close', 'close half of BTC'],
    ['close half btc when funding goes above 0.02%', 'BTC funding goes above 0.02% an hour', 'close half of BTC'],
    ['if btc rsi crosses above 70 then btc stop 45000', 'BTC RSI 14 goes above 70 on the 1h close', 'BTC stop to 45,000'],
  ])('reads %s', (line, words, act) => {
    expect(world().page().waits.look(line, 'BTC-PERP')).toMatchObject({ words, act, problem: null });
  });

  // Catches: half a sentence that ends in nothing, a stop whose place nobody can know, and an order for now made of one that waits.
  it.each([
    ['if eth rsi', 'When it does what?'],
    ['if eth rsi goes below 30 on 1h', 'What then?'],
    [
      'if eth rsi below 30 on 1h, buy $500 limit 1% below stop 2%',
      'Name the price of the order, or leave it out: then it goes at the market.',
    ],
    [
      'if eth rsi below 30 on 1h, buy $500 limit 50 below stop 2%',
      'Name the price of the order, or leave it out: then it goes at the market.',
    ],
    ['if btc rsi goes below 30, btc stop 2%', 'Enter a stop price. The market price at that time isn’t known.'],
    ['if eth rsi goes below 30 on the 2h, buy $500', 'It can follow candles of 1m, 5m, 15m, 1h, 4h or 1d, and not of 2h.'],
  ])('says what is missing in %s', (line, problem) => {
    expect(world().page().waits.look(line, 'BTC-PERP')).toMatchObject({ ask: null, problem });
  });

  // Catches: a condition chosen by mouse whose order is read as an order for now, or whose drawn line gets lost on the way through words.
  it('reads only what to do then, when the condition was chosen by mouse', async () => {
    const { state, page } = world();
    const tab = page();
    const line: Watch = {
      what: { is: 'price' },
      way: 'through',
      than: { is: 'line', from: { t: T0 - HOUR, p: 1400 }, to: { t: T0, p: 1410 } },
      frame: '1h',
      on: 'close',
    };
    expect(tab.waits.lookAt(line, '', 'ETH-PERP')).toMatchObject({ problem: 'What then?', next: ['buy $500 stop 2%', 'tell me'] });
    const look = tab.waits.lookAt(line, 'buy $500 stop 2%', 'ETH-PERP')!;
    expect(look).toMatchObject({
      words: 'ETH price crosses your line on the 1h close',
      act: 'long ETH, 500 USDC, stop 2% away',
      problem: null,
    });
    await tab.waits.make(look.ask!);
    expect(asks('createWait', state.asked)[0]).toMatchObject({ symbol: 'ETH-PERP', watch: line, wait: { plan: { stopAway: '2' } } });
  });

  // Catches: a stop "2 %" away that was fixed at the price of the day it was typed, and stands on the wrong side three days later.
  it('keeps a stop as a distance, and works it out from the price when it is reviewed', async () => {
    const { state, page, happens } = world();
    const tab = page();
    expect(await typed(tab, RSI)).toEqual({ id: 'w1' });
    expect(asks('createWait', state.asked)[0]).toMatchObject({
      symbol: 'ETH-PERP',
      watch: { what: { is: 'study', id: 'rsi', set: [14] }, way: 'below', than: { is: 'level', value: '30' }, frame: '1h', on: 'close' },
      wait: { frame: null, plan: { do: 'order', side: 'buy', value: '500', stopAway: '2' } },
    });
    expect(listed(tab)[0]).toMatchObject({ state: 'waiting', act: 'long ETH, 500 USDC, stop 2% away' });
    happens();
    const listedDraft = listed(tab)[0]!.draft!;
    expect(listedDraft).toMatchObject({ stop: '1440.6', target: 'none' });
    // 1 percent down since the list was drawn
    state.moved = { 'ETH-PERP': '1455.3' };
    const now = await tab.review(listedDraft);
    expect('draft' in now && now.draft).toMatchObject({ stop: '1426.2' });
    // one that was set by hand stays
    const own = await tab.review({ ...listedDraft, stop: '1400' } as Draft);
    expect('draft' in own && own.draft).toMatchObject({ stop: '1400' });
  });

  // Catches: "if btc …, buy eth $500 stop 2%" that keeps ETH's stop of today, because only the price of BTC was moved to see what is a distance.
  it('keeps the distance too when the order is in another market than the one it waits for', async () => {
    const { state, page, happens } = world();
    const tab = page();
    const lines = [
      'if btc rsi goes below 30 on 1h, buy eth $500 stop 2%',
      'if btc falls to 44k, buy eth $500 stop 2%',
      'if btc rsi goes below 25 on 1h, buy eth $500 stop 1400 target 5%',
    ];
    for (const line of lines) await typed(tab, line);
    expect(asks('createWait', state.asked).map((one) => (one as { wait: { plan: unknown } }).wait.plan)).toMatchObject([
      { symbol: 'ETH-PERP', stopAway: '2' },
      { symbol: 'ETH-PERP', stopAway: '2' },
      { symbol: 'ETH-PERP', stop: '1400', targetAway: '5' },
    ]);
    expect(tab.waits.look(lines[1]!, null)).toMatchObject({ act: 'long ETH, 500 USDC, stop 2% away' });
    state.moved = { 'ETH-PERP': '1455.3' };
    happens();
    expect(listed(tab).map(({ draft }) => (draft?.do === 'open' ? draft.stop : null))).toContain('1426.2');
  });

  // Catches: "target 2r" beside a stop at 1,400, kept as the share that 2 R is today: once ETH stands at 1,420 that would be 7 R.
  it('takes no distance that is another share of every price', async () => {
    const tab = world().page();
    for (const line of [
      'if eth rsi goes below 30 on 1h, buy $500 stop 1400 target 2r',
      'if btc falls to 44k, buy eth $500 stop 1400 target 2r',
    ])
      expect(tab.waits.look(line, 'ETH-PERP'), line).toMatchObject({ problem: 'Say the target as a price or in percent.' });
    // beside a stop in percent it is one
    expect(tab.waits.look('if eth rsi goes below 30 on 1h, buy $500 stop 2% target 2r', 'ETH-PERP')).toMatchObject({
      act: 'long ETH, 500 USDC, stop 2% away, target 4% away',
      problem: null,
    });
  });

  it('waits once for the same condition, and beside one for a price', async () => {
    const { page } = world();
    const tab = page();
    await typed(tab, RSI);
    expect(await typed(tab, 'if eth rsi closes below 30 on 1h buy $500 stop 2%')).toMatchObject({ refused: 'next.wait_same' });
    expect(await typed(tab, 'if eth falls to 1400, buy $500 stop 1370')).toEqual({ id: 'w2' });
    expect(await typed(tab, 'if eth rsi goes below 25 on 1h, buy $500 stop 2%')).toEqual({ id: 'w3' });
  });

  it('goes out once, like any other', async () => {
    const { state, page, device, happens } = world();
    const [tab, other] = [page(), device()];
    await typed(tab, 'if btc rsi goes above 70 on 1h, close half');
    happens();
    const [one, two] = [await read(tab), await read(other)];
    const said = await Promise.all([tab.send(one), other.send(two)]);
    expect(said.map(({ result }) => result).sort()).toEqual(['accepted', 'refused']);
    expect(state.sent).toHaveLength(1);
  });

  it('is an alert when it only says something', async () => {
    const { state, page } = world();
    const tab = page();
    for (const line of ['if eth rsi goes below 30 on 1h, tell me', 'when eth rsi < 30 alert me']) {
      expect(tab.waits.look(line, 'BTC-PERP'), line).toMatchObject({ act: 'tell me', until: null, problem: null });
      expect(await typed(tab, line)).toEqual({ id: 'a1' });
    }
    expect(asks('alert', state.asked)[0]).toMatchObject({ market: 'ETH-PERP', on: { says: 'RSI 14 below 30' } });
    expect(asks('createWait', state.asked)).toEqual([]);
    // an alert is read by its own reader, whatever it follows
    expect(tab.waits.look('tell me when eth rsi goes below 30 on 1h', 'BTC-PERP')).toBeNull();
    expect(tab.waits.look('alert eth 1500', 'BTC-PERP')).toBeNull();
    expect(tab.waits.look('tell me when btc is below 44k', 'BTC-PERP')).toBeNull();
  });
});

describe('when its moment comes', () => {
  // Catches: one waiting order carried out twice, from two tabs or by opening it again after it went out.
  it('may be reviewed in every tab, and goes out once', async () => {
    const { state, page, happens } = world();
    const [a, b] = [page(), page()];
    await typed(a, HALF);
    expect(listed(a)).toMatchObject([{ state: 'waiting', closes: T0 + 40 * 60_000, words: 'BTC closes the hour below 44,000' }]);
    happens();
    const [ready] = listed(b);
    const half: Draft = { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', wait: 'w1' };
    expect(ready).toMatchObject({ state: 'ready', draft: half, happened: { price: '43990', late: false } });
    const [first, second] = [await read(a), await read(b)];
    expect(await a.send(first)).toMatchObject({ result: 'accepted' });
    // the other tab still shows its review, and its list may be the old one
    expect(await b.send(second)).toMatchObject({
      result: 'refused',
      code: 'next.wait_over',
      words: expect.stringMatching(/Nothing was sent now/),
    });
    expect(state.sent).toEqual([half]);
    for (const tab of [a, b, page()]) {
      expect(listed(tab)).toEqual([]);
      expect(await tab.review(ready!.draft!)).toMatchObject({ refused: 'next.wait_over' });
    }
  });

  // Catches: a waiting order used up by a look at it, so that Back, a reload or another device leaves nothing to say yes to.
  it('is not answered by a look: it still asks here, after a reload and on another device', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    for (const one of [tab, tab, page(), page()]) {
      expect(await one.review(listed(one)[0]!.draft!)).toHaveProperty('preview');
      expect(listed(one)).toMatchObject([{ state: 'ready' }]);
    }
    expect(asks('answerWait', state.asked)).toEqual([]);
    const last = page();
    expect(await last.send(await read(last))).toMatchObject({ result: 'accepted' });
    expect(state.sent).toHaveLength(1);
  });

  // Catches (#16896): a waiting order lost because its review could not be read.
  it('keeps asking when its review could not be read', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    const works = state.review;
    state.review = () => ({ refused: 'next.exchange_away', words: 'The exchange can’t be reached right now.' });
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.exchange_away' });
    state.review = works;
    state.dead = new Set(['alerts']);
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_unread' });
    state.dead.clear();
    expect(listed(tab)).toMatchObject([{ state: 'ready' }]);
    expect(await tab.review(waited)).toHaveProperty('draft', waited);
  });

  // Catches: an order that goes out although our service never said that it may, or one that is lost because it didn't.
  it('sends nothing without the service’s answer, says so, and still asks', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    state.dead.add('answerWait');
    expect(await tab.send(await read(tab))).toMatchObject({
      result: 'refused',
      code: 'next.wait_unread',
      words: expect.stringMatching(/nothing was sent\. It still asks/),
    });
    expect(state.sent).toEqual([]);
    state.dead.clear();
    for (const one of [tab, page()]) expect(listed(one)).toMatchObject([{ state: 'ready' }]);
    expect(await tab.send(await read(tab))).toMatchObject({ result: 'accepted' });
    expect(state.sent).toHaveLength(1);
  });

  // Catches: "over already" said of an order of which nothing went out, because only the answer got lost.
  it('is given back when the service took it and its answer got lost', async () => {
    const { state, page, happens } = world();
    const [tab, other] = [page(), page()];
    await typed(tab, HALF);
    happens();
    state.lost = 'opened';
    expect(await tab.send(await read(tab))).toMatchObject({ code: 'next.wait_unread' });
    await vi.advanceTimersByTimeAsync(0);
    expect(state.sent).toEqual([]);
    state.lost = null;
    expect(listed(other)).toMatchObject([{ state: 'ready' }]);
    expect(await other.send(await read(other))).toMatchObject({ result: 'accepted' });
    expect(await tab.review(state.sent[0]!)).toMatchObject({ refused: 'next.wait_over' });
    expect(state.sent).toHaveLength(1);
  });

  it('still asks here while nobody could tell the service that nothing went out, and is told again until it hears', async () => {
    const { state, page, device, happens } = world();
    const [tab, other] = [page(), device()];
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    Object.assign(state, { lost: 'opened', cut: true });
    expect(await tab.send(await read(tab))).toMatchObject({ code: 'next.wait_unread' });
    state.lost = null;
    expect(state.rows[0]!.wait!.answer).toBe('opened');
    // the service counts it as taken, and only this browser knows better
    expect(await other.review(waited)).toMatchObject({ refused: 'next.wait_over' });
    expect(listed(tab)).toMatchObject([{ state: 'ready' }]);
    const again = await read(tab);
    state.dead.clear();
    expect(await tab.send(again)).toMatchObject({ result: 'accepted' });
    expect(state.sent).toEqual([waited]);
  });

  it('is told to the service again later, so that it asks everywhere without another press', async () => {
    const { state, page, device, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    Object.assign(state, { lost: 'opened', cut: true });
    await tab.send(await read(tab));
    state.lost = null;
    state.dead.clear();
    expect(listed(device())).toEqual([]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(listed(device())).toMatchObject([{ state: 'ready' }]);
  });

  // Catches: an order that nobody sent gone from every list, because the connection was away for longer than a page went on telling, or
  // because the page that knew was loaded again.
  it('still asks after a minute without a connection and a reload, and then on every device', async () => {
    const { state, page, device, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    Object.assign(state, { lost: 'opened', cut: true });
    expect(await tab.send(await read(tab))).toMatchObject({ code: 'next.wait_unread' });
    state.lost = null;
    await vi.advanceTimersByTimeAsync(60_000);
    const reloaded = page();
    const stop = reloaded.start();
    expect(state.rows[0]!.wait!.answer).toBe('opened');
    for (const one of [tab, reloaded]) expect(listed(one)).toMatchObject([{ state: 'ready' }]);
    state.dead.clear();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(listed(device())).toMatchObject([{ state: 'ready' }]);
    expect(await device().send(await read(device()))).toMatchObject({ result: 'accepted' });
    expect(state.sent).toHaveLength(1);
    stop();
  });

  // Catches: a message of an old try that reaches our service after it was given back, so that the order is gone without being sent.
  it('is given back again when the slow message of its try comes in later', async () => {
    const { state, call, page, device, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    state.lost = 'opened';
    await tab.send(await read(tab));
    state.lost = null;
    const [{ by }] = asks('answerWait', state.asked) as [{ by: string }];
    await vi.advanceTimersByTimeAsync(3_000);
    expect(state.rows[0]!.wait!.answer).toBeUndefined();
    await call({ path: 'notify.answerWait' }, { id: 'w1', answer: 'opened', by });
    expect(listed(device())).toEqual([]);
    const stop = tab.start();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(listed(device())).toMatchObject([{ state: 'ready' }]);
    stop();
  });

  // Catches: a try that is still being asked for given back by the next press, so that both go out.
  it('goes out once when two reviews are sent at the same moment, whatever gets lost', async () => {
    for (const lost of [null, 'opened', 'not_sent'] as const) {
      const { state, page, happens } = world();
      const [a, b] = [page(), page()];
      await typed(a, HALF);
      happens();
      state.lost = lost;
      const all = [await read(a), await read(a), await read(b)];
      await Promise.all([a.send(all[0]!), a.send(all[1]!), b.send(all[2]!)]);
      state.lost = null;
      await vi.advanceTimersByTimeAsync(20_000);
      const left = page();
      for (const one of listed(left)) await left.send((await left.review(one.draft!)) as Reviewed);
      expect([lost, state.sent.length]).toEqual([lost, 1]);
      expect(listed(page())).toEqual([]);
    }
  });

  it.each(['sent once more', 'taken away'])('goes out once when it is %s while the service’s answer is still on its way', async (what) => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const [first, second] = [await read(tab), await read(tab)];
    let arrives = () => undefined as void;
    state.onTheWay = new Promise((resolve) => (arrives = resolve));
    const sending = tab.send(first);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.rows[0]!.wait!.answer).toBe('opened');
    const other = what === 'taken away' ? tab.waits.drop('w1') : tab.send(second);
    await vi.advanceTimersByTimeAsync(0);
    arrives();
    expect(await sending).toMatchObject({ result: 'accepted' });
    expect(await other).toMatchObject(what === 'taken away' ? { refused: 'next.wait_sent' } : { code: 'next.wait_over' });
    expect(state.sent).toHaveLength(1);
  });

  it('asks again everywhere after the exchange refused it, and never after it may have gone out', async () => {
    const { state, page, happens } = world();
    const [tab, other] = [page(), page()];
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    state.outcome = { result: 'refused', code: 'x', words: 'The price moved.' };
    await tab.send(await read(tab));
    await vi.advanceTimersByTimeAsync(0);
    for (const one of [tab, other, page()]) {
      expect(listed(one)).toMatchObject([{ state: 'ready' }]);
      expect(await one.review(waited)).toHaveProperty('draft', waited);
    }
    // no answer: it may have gone out, so it is over
    state.outcome = { result: 'unanswered', words: 'We are asking the exchange.' };
    const rows = state.rows;
    await tab.send(await read(tab));
    for (const one of [tab, other, page()]) expect(await one.review(waited)).toMatchObject({ refused: 'next.wait_over' });
    // also where the list is still the one from before
    state.rows = rows;
    expect(listed(tab)).toEqual([]);
  });

  // Catches: a trade that comes back without the stop that was agreed.
  it('gives a new trade back with its risk, its stop and its target', async () => {
    const { page, happens } = world();
    const tab = page();
    await typed(tab, 'if eth falls to 1400, long eth risk 200 stop 1372 target 2r');
    happens();
    expect(listed(tab)[0]!.draft).toEqual({
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      size: { in: 'risk', amount: '200' },
      kind: 'market',
      stop: '1372',
      target: '1456',
      wait: 'w1',
    });
  });

  // Catches: more sold than was agreed. Half of 0.25 is 0.125, which is an eighth of 1.
  it('closes no more than was agreed when the position grew, and its own part when it shrank', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    state.held = [long('1')];
    expect(listed(tab)[0]!.draft).toMatchObject({ share: '0.125' });
    state.held = [long('0.1')];
    expect(listed(tab)[0]!.draft).toMatchObject({ share: '0.5' });
  });

  // Catches: half of 1 BTC sold where half of 0.25 was agreed, because the list was drawn before the position was read, or from its old size.
  it.each<[string, readonly Held[] | null, string]>([
    ['wasn’t read yet', null, '0.5'],
    ['is the old one', [long('0.25')], '0.5'],
  ])('closes no more than was agreed when the size on the page %s', async (_what, shown, share) => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    state.held = shown;
    state.exchange = [long('1')];
    const waited = listed(tab)[0]!.draft!;
    expect(waited).toMatchObject({ share });
    // half of 0.25 is 0.125, and that is an eighth of the 1 the exchange holds
    const reviewed = (await tab.review(waited)) as Reviewed;
    expect(reviewed).toMatchObject({ draft: { do: 'close', share: '0.125', wait: 'w1' }, preview: { size: '0.125' } });
    await tab.send(reviewed);
    expect(state.sent).toEqual([reviewed.draft]);
  });

  // Catches: a close that grows between two looks and is opened all the same.
  it('opens nothing while the review still comes to more than was agreed, or to an amount nobody can name', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    for (const size of ['0.126', null]) {
      state.review = (draft) => ({ id: 'r', draft, words: '', until: 0, preview: { size } as Preview }) as Reviewed;
      expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_more' });
    }
    state.review = (draft) => ({ id: 'r', draft, words: '', until: 0, preview: { size: '0.125' } as Preview }) as Reviewed;
    expect(await tab.review(waited)).toHaveProperty('draft', waited);
    expect(asks('answerWait', state.asked)).toEqual([]);
  });

  // Catches: an order called over because its position is missing in a list that is older than the position.
  it('isn’t over while what is held is being asked for again', async () => {
    const { state, page } = world();
    const tab = page();
    await typed(tab, HALF);
    Object.assign(state, { held: [], old: true });
    expect(listed(tab)).toMatchObject([{ state: 'waiting' }]);
    state.old = false;
    expect(listed(tab)).toMatchObject([{ state: 'over' }]);
  });

  it.each<[string, readonly Held[]]>([
    ['is closed', []],
    ['was turned round', [{ market: 'BTC-PERP', side: 'short' satisfies Side, size: '0.25' }]],
  ])('does nothing when its position %s', async (_what, held) => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    state.held = held;
    expect(listed(tab)).toMatchObject([{ state: 'over', why: expect.stringMatching(/position is closed/) }]);
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_gone' });
    expect(asks('answerWait', state.asked)).toEqual([]);
  });

  it('is only for the wallet it was written for', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    state.owner = OTHER;
    expect(listed(tab)).toMatchObject([{ state: 'ready', why: expect.stringMatching(/another wallet, 0x1111…1111/), does: null }]);
    expect(listed(tab)[0]!.draft).not.toHaveProperty('wait');
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_other_wallet' });
  });

  it('is not carried out before its moment, or for another market', async () => {
    const { page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    expect(await tab.review({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market', wait: 'w1' })).toMatchObject({
      refused: 'next.wait_early',
    });
    happens();
    expect(await tab.review({ do: 'close', market: 'ETH-PERP', share: '1', kind: 'market', wait: 'w1' })).toMatchObject({
      refused: 'next.wait_changed',
    });
  });
});

describe('when we trade on another exchange', () => {
  // Catches: an order for the old exchange that goes out on the new one from a review that was open already, or that is gone without a word.
  it('ends, says why, and doesn’t go out, also not from a review that was open', async () => {
    const { state, page, happens, moves } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const open = await read(tab);
    moves();
    const why = expect.stringContaining('when we traded on another exchange');
    expect(await tab.send(open)).toMatchObject({ result: 'refused', code: 'next.wait_moved', words: why });
    expect(await tab.review(open.draft)).toMatchObject({ refused: 'next.wait_moved', words: why });
    expect(state.sent).toEqual([]);
    expect(listed(tab)).toMatchObject([{ state: 'over', why, does: null }]);
    expect(await tab.waits.drop('w1')).toMatchObject({ id: 'w1' });
    expect(listed(tab)).toEqual([]);
  });
});

describe('the list', () => {
  // Catches: "nothing waits" shown while nobody could read what waits.
  it('says that it can’t be read, and never that it is empty', () => {
    const { state, page } = world();
    state.dead.add('alerts');
    expect(page().waits.read()).toMatchObject({ is: 'unknown', why: expect.stringMatching(/can’t be read/) });
  });

  it('lets one that asks pass, and takes one that waits away', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    await typed(tab, 'if btc falls to 43k, close btc');
    happens('w1');
    expect(await tab.waits.drop('w1')).toEqual({ id: 'w1', words: 'Taken off your list. Nothing was sent.' });
    expect(await tab.waits.drop('w2')).toEqual({ id: 'w2', words: 'It doesn’t wait any more. Nothing was sent.' });
    expect(state.asked.filter(([path]) => path === 'answerWait' || path === 'deleteAlert')).toEqual([
      ['answerWait', { id: 'w1', answer: 'passed' }],
      ['deleteAlert', { id: 'w2' }],
    ]);
    for (const one of [tab, page()]) expect(listed(one)).toEqual([]);
    expect(await tab.waits.drop('w1')).toMatchObject({ refused: 'next.wait_gone' });
  });

  // Catches: "taken off your list, nothing was sent" said of an order that another tab had sent.
  it('never says that one is taken away when it was sent, or when nobody can tell', async () => {
    const { state, page, happens } = world();
    const [tab, other] = [page(), page()];
    await typed(tab, HALF);
    happens();
    const before = state.rows;
    const reviewed = await read(other);
    await other.send(reviewed);
    const after = state.rows;
    expect(await page({ kept: { read: () => ({ value: before, at: T0 }), watch: () => () => undefined } }).waits.drop('w1')).toMatchObject({
      refused: 'next.wait_sent',
      words: expect.stringMatching(/was sent, or may have been/),
    });
    expect(state.rows).toEqual(after);
    state.rows = before;
    for (const path of ['alerts', 'answerWait']) {
      state.dead = new Set([path]);
      expect(await tab.waits.drop('w1')).toMatchObject({ refused: 'next.wait_kept' });
    }
  });

  it('takes one away whose try got no answer', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    Object.assign(state, { lost: 'opened', cut: true });
    await tab.send(await read(tab));
    expect(state.rows[0]!.wait!.answer).toBe('opened');
    state.lost = null;
    state.dead.clear();
    expect(await tab.waits.drop('w1')).toMatchObject({ id: 'w1' });
    expect(state.rows[0]!.wait!.answer).toBe('passed');
    expect(state.sent).toEqual([]);
  });
});

describe('through the engine itself', () => {
  const BTC = 'BTC-PERP';
  /** A long of 0.25 BTC with its stop, an order that waits, and tabs and devices that share the account and our service. */
  async function evening(line: string) {
    const [x, { state, call, page, device, happens }] = [exchange(), world()];
    const { call: settle } = x.asked.api;
    const both = {
      call: (one: never, input: never) => ((one as { name?: string }).name?.startsWith('trade.') ? settle(one, input) : call(one, input)),
    };
    const on = (orders: ReturnType<typeof x.tab>, make = page) =>
      make({
        api: () => both as never,
        venue: () => x.asked.venue,
        review: orders.review,
        send: orders.send,
        holds: (id) => orders.seen(id)?.positions.map(({ symbol, side, size }) => ({ market: symbol, side, size })),
      });
    const first = x.tab();
    const long = await first.review({
      do: 'open',
      market: BTC,
      side: 'long',
      size: { in: 'base', amount: '0.25' },
      kind: 'market',
      stop: '48000',
      target: 'none',
    });
    await running(first.send(long as Reviewed));
    const tab = on(first);
    await typed(tab, line);
    happens();
    const starts = () => {
      const stops = [first.start(), tab.start()];
      return () => stops.forEach((stop) => stop());
    };
    const grows = (amount: string) => void x.place({ symbol: BTC, side: 'buy', amount, price: '60000' });
    return {
      x,
      state,
      tab,
      other: on(x.tab()),
      device: on(x.device(), device),
      starts,
      grows,
      taken: () => asks('answerWait', state.asked),
    };
  }
  async function running<T>(job: Promise<T>): Promise<T> {
    let done = false;
    const mark = () => void (done = true);
    job.then(mark, mark);
    while (!done) await vi.advanceTimersByTimeAsync(100);
    return job;
  }
  const stops = (x: ReturnType<typeof exchange>) => x.resting(BTC).map((o) => [o.trigger?.price, o.remaining]);

  // Catches: more closed than was agreed, because the position grew after the review.
  it('closes what was agreed and no more, also when the position grows before it leaves or on its way', async () => {
    const { x, tab, other, grows, taken } = await evening(HALF);
    const old = await read(tab);
    expect(old.preview.size).toBe('0.125');
    grows('0.75');
    expect(await running(tab.send(old))).toMatchObject({ result: 'refused', code: 'next.account_changed' });
    expect(x.held(BTC)).toBe('1');
    // nothing went out, so it asks again in the other tab, for the amount that was agreed
    const now = await read(other);
    expect(now.preview.size).toBe('0.125');
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      grows('1');
    };
    expect(await running(other.send(now))).toMatchObject({ result: 'accepted', filled: '0.125' });
    expect(x.held(BTC)).toBe('1.875');
    expect(taken().map((one) => (one as { answer: string }).answer)).toEqual(['opened', 'not_sent', 'opened']);
  });

  it('is sent by one of two tabs and a second device that press at the same moment', async () => {
    const { x, tab, other, device } = await evening(HALF);
    const all = [tab, other, device];
    const reviews = await Promise.all(all.map(read));
    const answers = await running(Promise.all(all.map((one, i) => one.send(reviews[i]!))));
    expect(answers.filter((one) => one.result === 'accepted')).toHaveLength(1);
    expect(x.held(BTC)).toBe('0.125');
    await vi.advanceTimersByTimeAsync(20_000);
    for (const one of all) expect(listed(one)).toEqual([]);
  });

  // Catches: an order counted as sent for good although the exchange never saw it, and one that was filled asking again.
  it.each<['cut before' | 'cut after', string]>([
    ['cut before', '0.25'],
    ['cut after', '0.125'],
  ])('says that it may have gone out when no answer came, and finds out by itself: %s', async (fault, held) => {
    const { x, tab, other, device, starts } = await evening(HALF);
    const waited = listed(tab)[0]!.draft!;
    x.faults.set(BTC, fault);
    x.state.settle = false;
    expect(await running(tab.send(await read(tab)))).toMatchObject({ result: 'unanswered' });
    const stop = starts();
    await vi.advanceTimersByTimeAsync(30_000);
    for (const one of [tab, other, device]) expect(listed(one)).toEqual([]);
    // while it is asked for, nothing goes out a second time
    for (const one of [tab, other])
      expect(await one.review(waited)).toMatchObject({ refused: 'next.held', words: expect.stringMatching(/no answer yet/) });
    expect(await device.review(waited)).toMatchObject({ refused: 'next.wait_over', words: expect.stringMatching(/may have been sent/) });
    // the connection is back
    x.faults.clear();
    x.state.settle = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(x.held(BTC)).toBe(held);
    if (fault === 'cut before') {
      for (const one of [tab, other, device]) expect(listed(one)).toMatchObject([{ state: 'ready' }]);
      expect(await running(tab.send(await read(tab)))).toMatchObject({ result: 'accepted' });
    }
    expect(x.held(BTC)).toBe('0.125');
    await vi.advanceTimersByTimeAsync(10_000);
    for (const one of [tab, other, device]) expect(listed(one)).toEqual([]);
    stop();
  });

  // Catches: an order gone for good because the answer to what had to go before it got lost, and the order itself was never sent.
  it('asks again when only the step before it was sent', async () => {
    const { x, tab, other, starts } = await evening('if eth falls to 1400, long eth $500 stop 1372');
    const ETH = 'ETH-PERP';
    x.priceTo(ETH, '1470');
    // a stop left over from a trade that is closed: it has to go first
    const order = { symbol: ETH, amount: '0.1' } as const;
    x.place({ ...order, side: 'buy', price: '1500' });
    x.place({ ...order, side: 'sell', price: '1300', reduceOnly: true, trigger: { price: '1350', source: 'mark', role: 'stop_loss' } });
    x.place({ ...order, side: 'sell', price: '1400' });
    expect([x.held(ETH), x.resting(ETH).length]).toEqual(['0', 1]);
    x.faults.set(ETH, 'cut after');
    const stop = starts();
    expect(await running(tab.send(await read(tab)))).toMatchObject({
      result: 'unanswered',
      words: expect.stringMatching(/Your order has not been sent/),
    });
    x.faults.clear();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(x.held(ETH)).toBe('0');
    for (const one of [tab, other]) expect(listed(one)).toMatchObject([{ state: 'ready' }]);
    expect(await running(tab.send(await read(tab)))).toMatchObject({ result: 'accepted' });
    expect(x.held(ETH)).not.toBe('0');
    stop();
  });

  // Catches: an order used up by a press that could not send anything.
  it('isn’t taken for a review that is too old to be sent', async () => {
    const { x, tab, taken } = await evening(HALF);
    const old = await read(tab);
    // This one closes half, and a way out goes for 60 seconds.
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await running(tab.send(old))).toMatchObject({ code: 'next.review_old' });
    expect(taken()).toEqual([]);
    expect(await running(tab.send(await read(tab)))).toMatchObject({ result: 'accepted' });
    expect(x.held(BTC)).toBe('0.125');
  });

  // Catches: a way out that waited, refused after half a minute, or gone out twice for two presses on one review.
  it('closes half once from a review of 31 seconds, also when it is pressed twice', async () => {
    const { x, tab } = await evening(HALF);
    const one = await read(tab);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await running(tab.send(one))).toMatchObject({ result: 'accepted' });
    await running(tab.send(one));
    expect(x.held(BTC)).toBe('0.125');
  });

  // Catches: a stop that was moved halfway told as if nothing went out, and asked for again.
  it('doesn’t ask again about a stop whose new one stands while the old one couldn’t be cancelled', async () => {
    const { x, tab, other } = await evening('if btc closes the hour above 50k, btc stop 49000');
    // Below 44,000 that stop would sell all of it at once, so it doesn't wait for it.
    expect(tab.waits.look('if btc closes the hour below 44k, btc stop 49000', BTC)).toMatchObject({
      ask: null,
      problem: 'A long’s stop goes below the price, 44,000.',
    });
    const waited = listed(tab)[0]!.draft!;
    x.faults.set(BTC, 'cancels');
    expect(await running(tab.send(await read(tab)))).toMatchObject({
      result: 'refused',
      code: 'next.move_unfinished',
      words: expect.stringMatching(/^The new one stands, and the old one is still there too\./),
    });
    expect(stops(x)).toEqual([
      ['48000', '0.25'],
      ['49000', '0.25'],
    ]);
    for (const one of [tab, other]) {
      expect(listed(one)).toEqual([]);
      expect(await one.review(waited)).toMatchObject({ refused: 'next.wait_over' });
    }
  });
});

// Catches: "if" typed on a page just opened threw in Search while the open trade's price was still on its way.
it('offers how an “if” can go on before the price of the open trade is read', () => {
  const pos = [
    { market: 'BTC-PERP', dir: 1 },
    { market: 'ETH-PERP', dir: 1 },
  ];
  const asks = (read: readonly string[], here: string | null) =>
    readWait(
      {
        mine: { pos, coins: [], orders: [], watch: [] } as never,
        look: {
          market: (id) => markets.find((one) => one.id === id) ?? null,
          mark: (id) => (read.includes(id) ? parse(PRICES[id as keyof typeof PRICES]) : null),
          best: () => ({ bid: null, ask: null }),
        },
        all: markets,
        now: T0,
        at: () => ({}) as never,
      },
      'if ',
      here,
    );
  expect(asks([], 'BTC-PERP')).toMatchObject({ problem: 'If what?', next: [] });
  // The trade whose price is there is the example, and not the one without.
  expect(asks(['ETH-PERP'], null)!.next[0]).toMatch(/^if eth closes the hour below 1,?4\d\d/);
});
