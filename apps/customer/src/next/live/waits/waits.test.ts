import type { WaitDraft, WaitPlan } from '@intafaced/contracts/alert-wait';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PriceAlert } from '../../../features/notifications/screen/notify-api';
import type { Draft, Known, Market, Outcome, Preview, Refused, Reviewed, Side } from '../../plug';
import type { Wait } from '../../plug/waits';
import { dec, str, times } from '../../../data/decimal';
import { mul, ONE, parse } from '../say/seen';
import type { Answer, Store } from '../store';
import { createWaits, type WaitsDeps } from './index';
import type { Held } from './plan';

const T0 = Date.parse('2026-12-13T10:20:00.000Z');
const HOUR = 3_600_000;
const MINE = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const PRICES = { 'BTC-PERP': '46000', 'ETH-PERP': '1470', 'HYPE-USDC': '64' } as const;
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

/** Our service with its rows, and as many pages of the app as a test wants. Every request it gets is written down. */
function world() {
  const state = {
    rows: [] as PriceAlert[],
    asked: [] as (readonly [string, unknown])[],
    /** Which calls get no answer, and which the service turns down. */
    dead: new Set<string>(),
    turns: null as string | null,
    owner: MINE as string | null,
    user: 'u1' as string | null,
    held: [long('0.25')] as readonly Held[] | null,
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
    const { id, answer } = input as { id: string; answer: 'opened' | 'passed' };
    switch (path) {
      case 'alerts':
        return { ok: true, data: { items: state.rows, evaluation: { markSource: 'live', canFire: true, code: null } } };
      case 'createWait': {
        const wait = input as { symbol: string; direction: 'above' | 'below'; targetPrice: string; wait: WaitDraft };
        const row: PriceAlert = {
          id: `w${state.rows.length + 1}`,
          userId: 'u1',
          marketId: wait.symbol,
          market: { kind: 'venue', symbol: wait.symbol },
          kind: 'price',
          direction: wait.direction,
          targetPrice: wait.targetPrice,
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
      case 'answerWait':
        change(id, ({ wait }) => ({ wait: { ...wait, answer: wait.answer === 'opened' ? 'opened' : answer } }));
        return { ok: true, data: { alert: state.rows.find((row) => row.id === id) } };
      default:
        state.rows = state.rows.filter((row) => row.id !== id);
        return { ok: true, data: { deleted: true } };
    }
  };
  const taken = new Map<string, Promise<unknown>>();
  const request = async (name: string, run: () => Promise<unknown>) => {
    const mine = (taken.get(name) ?? Promise.resolve()).then(run, run);
    taken.set(name, mine);
    return mine;
  };
  const store = <T>(read: () => T): Store<T> => ({ read, watch: () => () => undefined });
  const amount = (one: string) => parse(one);
  const page = (over: Partial<WaitsDeps> = {}) =>
    createWaits({
      api: () => ({ call }) as never,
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
          coins: [],
          orders: [],
          watch: [],
          setting: () => ({ lev: 5n * ONE, mode: 'cross' }),
          lastRisk: null,
          money: { equity: amount('10000'), free: amount('10000') },
        },
        look: {
          market: (id) => markets.find((one) => one.id === id) ?? null,
          mark: (id) => amount(PRICES[id as keyof typeof PRICES]),
          best: (id) => ({ bid: amount(PRICES[id as keyof typeof PRICES]), ask: amount(PRICES[id as keyof typeof PRICES]) }),
        },
        all: markets,
      }),
      positions: store((): Known<readonly Held[]> =>
        state.held ? { is: 'known', value: state.held, at: Date.now() } : { is: 'unknown', why: '' },
      ),
      holds: () => state.exchange ?? state.held ?? undefined,
      preview: () => ({ problems: [] }) as never,
      previewAt: () => ({ problems: [] }) as never,
      review: async (draft) => {
        state.reviews += 1;
        return state.review(draft);
      },
      send: async (reviewed) => {
        state.sent.push(reviewed.draft);
        return state.outcome;
      },
      from: [],
      locks: { request } as never,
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
  return { state, page, happens };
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
  // Catches: the loss of the whole position said as if it were that of an order that brings no stop.
  it('says of an order without a stop that it has none, also when the position it adds to has one', () => {
    const previewAt = () =>
      ({ problems: [], size: '0.1', price: '47000', ifStop: '-531.6', stops: { covers: '0.25', of: '0.35' } }) as never;
    const { page } = world();
    expect(page({ previewAt }).waits.look('if btc rises to 47k, long btc 0.1 no stop', 'BTC-PERP')?.effect).toBe(
      '0.1 BTC at 47,000. No stop.',
    );
  });

  // Catches: "Makes 189.24" for a close at 60,000 while the price stood at 50,000, and a stop over the market it would buy at.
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
  it('says that an exit comes first only when it lies between the price and where this would happen', () => {
    const { state, page } = world();
    state.target = '48000';
    const warns = (line: string) => page().waits.look(line, 'BTC-PERP')?.warns;
    expect(warns('if btc closes the hour above 49k, close half')).toBe('Your target at 48,000 comes first and closes it.');
    expect(warns('if btc closes the hour below 50k, close half')).toBeNull();
  });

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
    ['no wallet is connected', (state) => (state.owner = null), /Connect the wallet/],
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

  it.each([
    ['if btc closes the 15 minutes below 44k, close half', /1h, 4h or 1d/],
    ['if btc falls to 44k, tell me', /Only an order can wait/],
    ['if btc falls to 44k, close half, stop to entry', /does one thing/],
  ])('says while it is typed: %s', (line, words) => {
    const seen = world().page().waits.look(line, null);
    expect(seen?.ask).toBeNull();
    expect(seen?.problem).toMatch(words);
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

describe('when its moment comes', () => {
  // Catches: one waiting order carried out twice, from two tabs or by opening it again after it went out.
  it('is reviewed in one tab only, and goes out once', async () => {
    const { state, page, happens } = world();
    const [a, b] = [page(), page()];
    await typed(a, HALF);
    expect(listed(a)).toMatchObject([{ state: 'waiting', closes: T0 + 40 * 60_000, words: 'BTC closes the hour below 44,000' }]);
    happens();
    const [ready] = listed(b);
    const half: Draft = { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', wait: 'w1' };
    expect(ready).toMatchObject({ state: 'ready', draft: half, happened: { price: '43990', late: false } });
    const answers = await Promise.all([a.review(ready!.draft!), b.review(ready!.draft!)]);
    expect(answers.map((one) => ('refused' in one ? one.refused : 'reviewed'))).toEqual(['reviewed', 'next.wait_over']);
    expect(asks('answerWait', state.asked)).toEqual([{ id: 'w1', answer: 'opened' }]);
    expect(listed(b)).toEqual([]);
    // the page that opened it may read its review again until it went out
    expect(listed(a)).toMatchObject([{ state: 'ready' }]);
    const again = await a.review(ready!.draft!);
    if ('refused' in again) throw new Error(again.words);
    expect((await a.send(again)).result).toBe('accepted');
    expect(state.sent).toEqual([half]);
    expect(await a.review(ready!.draft!)).toMatchObject({ refused: 'next.wait_over' });
    expect(listed(a)).toEqual([]);
  });

  // Catches (#16896): a waiting order lost because its review could not be read.
  it('keeps asking when its review could not be read, and when the opening could not be written down', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    const works = state.review;
    state.review = () => ({ refused: 'next.exchange_away', words: 'The exchange can’t be reached right now.' });
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.exchange_away' });
    state.review = works;
    state.dead.add('answerWait');
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_unread' });
    state.dead = new Set(['alerts']);
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_unread' });
    state.dead.clear();
    expect(listed(tab)).toMatchObject([{ state: 'ready' }]);
    expect(await tab.review(waited)).toHaveProperty('draft', waited);
  });

  it('may be reviewed again after the exchange refused it, for nothing went out', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    happens();
    const waited = listed(tab)[0]!.draft!;
    state.outcome = { result: 'refused', code: 'x', words: 'The price moved.' };
    await tab.send((await tab.review(waited)) as Reviewed);
    expect(await tab.review(waited)).toHaveProperty('draft', waited);
    // no answer: it may have gone out, so it is over
    state.outcome = { result: 'unanswered', words: 'We are asking the exchange.' };
    await tab.send((await tab.review(waited)) as Reviewed);
    expect(await tab.review(waited)).toMatchObject({ refused: 'next.wait_over' });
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
    expect(asks('answerWait', state.asked)).toEqual([]);
    expect(await tab.review(waited)).toHaveProperty('draft', waited);
    expect(asks('answerWait', state.asked)).toEqual([{ id: 'w1', answer: 'opened' }]);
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

describe('the list', () => {
  // Catches: "nothing waits" shown while nobody could read what waits.
  it('says that it can’t be read, and never that it is empty', () => {
    const { state, page } = world();
    state.dead.add('alerts');
    expect(page().waits.read()).toMatchObject({ is: 'unknown', why: expect.stringMatching(/can’t be read/) });
  });

  it('says that nobody was looking, that it came late and that its time is over', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, 'if btc falls to 44k, close half');
    vi.setSystemTime(T0 + HOUR);
    expect(listed(tab)[0]!.why).toMatch(/Nobody has looked since/);
    happens('w1', true);
    expect(listed(tab)).toMatchObject([{ state: 'ready', happened: { late: true, words: 'BTC fell to 44,000' } }]);
    state.rows = state.rows.map((row) => ({ ...row, status: 'expired', wait: { ...row.wait!, fired: null }, expiresAt: at(T0 + HOUR) }));
    expect(listed(tab)).toMatchObject([{ state: 'over', why: expect.stringMatching(/hadn’t happened/), does: null }]);
  });

  it('lets one that asks pass, and takes one that waits away', async () => {
    const { state, page, happens } = world();
    const tab = page();
    await typed(tab, HALF);
    await typed(tab, 'if btc falls to 43k, close btc');
    happens('w1');
    expect(await tab.waits.drop('w1')).toEqual({ id: 'w1' });
    expect(await tab.waits.drop('w2')).toEqual({ id: 'w2' });
    expect(state.asked.slice(-2)).toEqual([
      ['answerWait', { id: 'w1', answer: 'passed' }],
      ['deleteAlert', { id: 'w2' }],
    ]);
    expect(listed(tab)).toEqual([]);
  });
});
