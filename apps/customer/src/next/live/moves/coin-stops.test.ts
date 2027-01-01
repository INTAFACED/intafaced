/** The stop on a coin, against a pretend service that keeps the stops, and can lose a question, lose its answer, or refuse. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dec, type Scaled } from '../../../data/decimal';
import type { Draft, Outcome, Refused, Reviewed } from '../../plug';
import { createCoinStops, type CoinNow, type StopRow } from './coin-stops';

const OWNER = '0x00000000000000000000000000000000000000a1';
const parse = (text: string): Scaled => dec(text) ?? 0n;
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const says = (code: string, message: string) => ({ ok: false as const, reason: 'refused' as const, status: 422, code, message });
type Fault = 'lost before' | 'lost after' | 'refused';
type Row = StopRow & { name: string };

function world() {
  const rows: Row[] = [];
  const asked: { do: string; name?: string; quantity?: string; at?: string }[] = [];
  /** How many stops watched the coin after each thing that happened. */
  const watched: number[] = [];
  const state = {
    has: '2',
    bid: '100' as string | null,
    allowed: true as boolean | null,
    agreed: true as boolean | null,
    readable: true,
    owner: OWNER as string | null,
    onRead: null as (() => void) | null,
    /** What goes wrong, one for each question, in turn. */
    faults: [] as (Fault | null)[],
    allow: 0,
  };
  const live = () => rows.filter((one) => one.status === 'armed');
  /** The service's own answer comes first, then what the way there and back makes of it. */
  const through = async <T>(act: () => T): Promise<T | typeof lost | ReturnType<typeof says>> => {
    const fault = state.faults.shift() ?? null;
    if (fault === 'lost before') return lost;
    if (fault === 'refused') return says('trade.spot_conditional_insufficient', 'The service said no.');
    const answer = act();
    watched.push(live().length);
    return fault === 'lost after' ? lost : answer;
  };
  const row = (name: string, at: string, quantity: string, more: Partial<StopRow> = {}): Row => ({
    id: `id-${name}`,
    name,
    kind: 'stop_market',
    symbol: 'SOL-USDC',
    side: 'sell',
    quantity,
    status: 'armed',
    triggerPrice: at,
    failure: null,
    cancelReason: null,
    createdAt: '2026-12-24T10:00:00.000Z',
    ...more,
  });
  const change = (one: Row, more: Partial<StopRow>) => Object.assign(one, more);
  const venue = {
    spotOrders: async () => {
      state.onRead?.();
      return { ok: true, data: { orders: rows.map((one) => ({ ...one })) } };
    },
    createSpotOrder: (want: { clientOrderId: string; quantity: string; triggerPrice: string }) => {
      asked.push({ do: 'set', name: want.clientOrderId, quantity: want.quantity, at: want.triggerPrice });
      return through(() => {
        const there = rows.find((one) => one.name === want.clientOrderId);
        if (there && (there.triggerPrice !== want.triggerPrice || there.quantity !== want.quantity))
          return says('trade.spot_conditional_key_reused', 'That name is taken.');
        const conditional = there ?? row(want.clientOrderId, want.triggerPrice, want.quantity);
        if (!there) rows.push(conditional);
        return { ok: true, data: { restsOn: 'engine', conditional: { ...conditional }, reused: Boolean(there), entry: null } };
      });
    },
    modifySpotOrder: (id: string, to: { triggerPrice: string }) => {
      asked.push({ do: 'move', at: to.triggerPrice });
      return through(() => {
        const there = live().find((one) => one.id === id);
        return there
          ? { ok: true, data: { ...change(there, to) } }
          : says('trade.spot_conditional_final', 'that order is already triggered');
      });
    },
    cancelSpotOrder: (id: string) => {
      asked.push({ do: 'cancel' });
      return through(() => {
        const there = rows.find((one) => one.id === id);
        if (!there) return says('trade.spot_conditional_unknown', 'no such order');
        if (there.status !== 'armed' && there.status !== 'cancelled') return says('trade.spot_conditional_final', 'already triggered');
        return { ok: true, data: { ...change(there, { status: 'cancelled' }) } };
      });
    },
  };
  const now = (): CoinNow => ({
    base: 'SOL',
    quote: 'USDC',
    lot: '0.01',
    least: '10',
    step: () => '0.01',
    bid: state.bid,
    has: parse(state.has),
    bps: parse('17'),
    cost: parse('80'),
    stops: state.readable ? rows.map((one) => ({ ...one })) : null,
    target: null,
    allowed: state.allowed,
    agreed: state.agreed,
  });
  const standing = { equity: null, free: null, marginUsed: null };
  const tab = () =>
    createCoinStops({
      venue: () => venue,
      acting: () => ({ owner: state.owner }),
      isCoin: (market: string) => !market.endsWith('-PERP'),
      glance: now,
      fresh: async () => now(),
      standing: () => standing,
      allow: (what: string) => ({
        words: 'Allow it first',
        next: { words: what === 'stops' ? 'Allow stops' : what, start: async () => undefined },
      }),
      locks: { request: (_: string, __: unknown, go: (lock: object) => unknown) => go({}) },
      pause: async () => undefined,
    } as never);
  return { state, rows, live, asked, watched, row, tab };
}

let w: ReturnType<typeof world>;
beforeEach(() => void (w = world()));

const stop = (at: string): Draft => ({ do: 'protect', market: 'SOL-USDC', stop: at, target: 'keep' });
const isRefused = (one: Reviewed | Refused): one is Refused => 'refused' in one;
async function reviewed(draft: Draft, tab = w.tab()): Promise<Reviewed> {
  const review = await tab.review(draft);
  if (isRefused(review)) throw new Error(review.words);
  return review;
}
async function go(draft: Draft, tab = w.tab()): Promise<Outcome> {
  return tab.send(await reviewed(draft, tab));
}
const standsAt = () => w.live().map((one) => [one.triggerPrice, one.quantity]);

describe('a stop on a coin', () => {
  it('asks the service for exactly what the review said, and says what it brings with every fee paid', async () => {
    const tab = w.tab();
    const review = await reviewed(stop('70'), tab);
    // 2 at 70 is 140, less 0.17 % of it, against the 160 that they cost
    expect(review.preview).toMatchObject({
      size: '2',
      value: '140',
      fee: '0.238',
      arrives: { asset: 'USDC', amount: '139.762' },
      ifStop: '-20.238',
    });
    expect(review.words).toMatch(/70 or lower, 2 SOL is sold at market, for about 139\.76 USDC after fees of about 0\.24 USDC/);
    // Giving up after handoff can no longer change the answer.
    const quit = new AbortController();
    expect(await tab.send(review, { stop: quit.signal, left: () => quit.abort() })).toMatchObject({ result: 'accepted', protected: true });
    expect(w.asked).toMatchObject([{ do: 'set', quantity: review.preview.size, at: '70' }]);
    // the same review sent again is the same answer, and nothing more goes out
    await tab.send(review);
    expect(w.asked).toHaveLength(1);
  });

  it('counts whole steps of the coin only, and puts “entry” where nothing is lost', async () => {
    w.state.has = '2.0199';
    expect((await reviewed(stop('70'))).preview.size).toBe('2.01');
    // 80 / 0.9983 is 80.1362…: the next step above it
    const even = await reviewed(stop('entry'));
    expect(even.preview.exits?.stop).toBe('80.14');
    expect(Number(even.preview.ifStop)).toBeGreaterThanOrEqual(0);
  });

  it.each([
    ['at or above the price of now', () => stop('100'), /has to be below the current price/],
    ['between two steps', () => stop('70.005'), /increments of 0\.01/],
    ['under the smallest order', () => stop('4'), /minimum order/],
    ['with nothing there', () => ((w.state.has = '0'), stop('70')), /no SOL/],
    ['without a price', () => ((w.state.bid = null), stop('70')), /No SOL price/],
    ['while the stops can’t be read', () => ((w.state.readable = false), stop('70')), /can’t be read/],
    ['when none is there to take away', () => stop('none'), /No stop loss on your SOL/],
    [
      'when today’s desk tied it to a target',
      () => (w.rows.push(w.row('pair', '60', '2', { kind: 'oco' })), stop('70')),
      /linked stop loss and take profit/,
    ],
  ] as const)('refuses one %s, and nothing is asked', async (_, make, words) => {
    const review = await w.tab().review(make());
    expect('words' in review && 'refused' in review ? review.words : '').toMatch(words);
    expect(w.asked).toEqual([]);
  });

  it('offers the permission before the first one, and never says yes without it', async () => {
    w.state.allowed = false;
    const review = await w.tab().review(stop('70'));
    expect(review).toMatchObject({ refused: 'next.no_coin_stop', words: 'Allow it first', next: { words: 'Allow stops' } });
    w.state.allowed = null;
    expect(await w.tab().review(stop('70'))).toMatchObject({ words: expect.stringMatching(/can’t check/) });
  });

  // The sale has our fee: whoever never agreed to it had a stop that the exchange turned down on the day it was needed.
  it.each([
    [true, 'fee'],
    [false, 'stops and fee'],
  ] as const)('asks for the fee too, in the same step (stops allowed: %s)', async (allowed, what) => {
    Object.assign(w.state, { allowed, agreed: false });
    expect(await w.tab().review(stop('70'))).toMatchObject({ refused: 'next.no_coin_stop', next: { words: what } });
    expect(await w.tab().review({ ...stop('70'), stop: 'none' } as Draft)).not.toMatchObject({ next: { words: what } });
  });

  it.each(['none', '70'])('keeps the stop changed from another tab after reviewing %s', async (at) => {
    w.rows.push(w.row('first', '60', '2'));
    const tab = w.tab();
    const review = await reviewed(stop(at), tab);
    w.rows[0] = w.row('first', '65', '2');
    expect(await tab.send(review)).toMatchObject({ result: 'refused', code: 'next.stop_changed' });
    expect(w.asked).toEqual([]);
    expect(w.live()).toMatchObject([{ triggerPrice: '65', quantity: '2' }]);
  });

  // Catches: the wallet or review can change while the last read is in flight, after the market lock is taken.
  it.each(['next.other_wallet', 'next.review_old', 'next.stopped'])(
    'stops before handing off a coin stop when the last read ends with %s',
    async (code) => {
      const tab = w.tab();
      const one = await reviewed(stop('70'), tab);
      const clock = vi.spyOn(Date, 'now');
      const quit = new AbortController();
      const left = vi.fn();
      w.state.onRead = () => {
        if (code === 'next.other_wallet') w.state.owner = null;
        else if (code === 'next.review_old') clock.mockReturnValue(one.until);
        else {
          quit.abort();
          w.rows[0] = w.row('changed', '65', '2');
        }
      };
      try {
        const result = await tab.send(one, { stop: quit.signal, left });
        expect(result).toMatchObject({ result: 'refused', code, words: expect.stringContaining('Nothing was sent.') });
        expect(left).not.toHaveBeenCalled();
        expect(w.asked).toEqual([]);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('sends nothing for another wallet than the one that saw the review', async () => {
    const tab = w.tab();
    const review = await reviewed(stop('70'), tab);
    w.state.owner = '0x00000000000000000000000000000000000000b2';
    expect(await tab.send(review)).toMatchObject({ result: 'refused' });
    expect(w.asked).toEqual([]);
  });
});

/** Every way the first four questions can be lost or refused, for a coin that had no stop, one, or one of another size. */
const FAULTS: (Fault | null)[] = [null, 'lost before', 'lost after', 'refused'];
const EVERY = FAULTS.flatMap((a) => FAULTS.flatMap((b) => FAULTS.map((c) => [a, b, c] as const)));

describe('whatever happens to the answers', () => {
  it.each([
    ['none', []],
    ['one', [['60', '2']]],
    ['one of another size', [['60', '1.5']]],
    [
      'two',
      [
        ['60', '1'],
        ['50', '1'],
      ],
    ],
  ] as const)('with %s there before, it is never without a stop on the way, and asking again ends with one', async (_, before) => {
    for (const faults of EVERY) {
      w = world();
      before.forEach(([at, size], i) => w.rows.push(w.row(`old-${i}`, at, size)));
      w.state.faults = [...faults];
      const tab = w.tab();
      const first = await go(stop('70'), tab);
      // what was there stays until the new one stands
      if (before.length) expect(Math.min(...w.watched, w.live().length), faults.join()).toBeGreaterThan(0);
      // a yes means that it stands, and a no that it doesn't
      const isThere = w.live().some((one) => one.triggerPrice === '70' && one.quantity === '2');
      if (first.result === 'accepted') expect(isThere, faults.join()).toBe(true);
      if (first.result === 'refused') expect(isThere, faults.join()).toBe(false);
      w.state.faults = [];
      expect(await go(stop('70'), tab), faults.join()).toMatchObject({ result: 'accepted', protected: true });
      expect(standsAt(), faults.join()).toEqual([['70', '2']]);
    }
  });

  it('a stop whose answer never came keeps its name, so the next try is the same stop', async () => {
    const tab = w.tab();
    w.state.faults = ['lost before', 'lost before', 'lost before', 'lost before'];
    expect(await go(stop('70'), tab)).toMatchObject({ result: 'unanswered', words: expect.stringMatching(/may already be active/) });
    await go(stop('70'), tab);
    expect(new Set(w.asked.map((one) => one.name)).size).toBe(1);
    expect(standsAt()).toEqual([['70', '2']]);
  });

  it('an old one that won’t go is told beside the new one that stands', async () => {
    w.rows.push(w.row('old', '60', '1.5'));
    w.state.faults = [null, 'refused'];
    expect(await go(stop('70'))).toMatchObject({
      result: 'accepted',
      protected: true,
      parts: [{ state: 'done' }, { state: 'refused', words: expect.stringMatching(/60 may still be active/) }],
    });
  });

  it('taking it away says yes only when none is left', async () => {
    for (const faults of EVERY) {
      w = world();
      w.rows.push(w.row('old', '60', '2'));
      w.state.faults = [...faults, null];
      const outcome = await go(stop('none'));
      if (outcome.result === 'accepted') expect(w.live(), faults.join()).toEqual([]);
      if (outcome.result === 'refused') expect(w.live(), faults.join()).toHaveLength(1);
    }
    w = world();
    w.rows.push(w.row('old', '60', '2'));
    const tab = w.tab();
    const review = await reviewed(stop('none'), tab);
    w.rows[0]!.status = 'firing';
    expect(await tab.send(review)).toMatchObject({ result: 'refused', words: expect.stringMatching(/already triggered/) });
  });
});
