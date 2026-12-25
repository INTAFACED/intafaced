// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetAccountLasts } from '../../features/trade/screen/futures/account-lasts-read';
import { replay, type ReplayAsk } from '../../features/trade/screen/futures/account-replay';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import type { Draft, Preview } from '../plug';
import { createLasts, type Counted } from './lasts';

const counted = vi.hoisted(() => ({ asks: [] as unknown[], hold: null as Promise<void> | null }));
vi.mock('../../features/trade/screen/futures/account-replay-run', () => ({
  replayInWorker: async (ask: ReplayAsk) => {
    counted.asks.push(ask);
    await counted.hold;
    return replay(ask);
  },
}));

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-20T18:00:00Z');
const asOf = new Date(NOW).toISOString();
const known = <T>(value: T) => ({ known: true as const, value });

/**
 * Days that stand at 100 and today's unfinished one. Every 40th dips to 92, and the 40th, 160th, 280th and 400th to 80. What only 80
 * can close had lost its money in 3 × 54 + 40 = 202 of the 400 runs by day 54, and what 92 can close in 10 × 20 = 200 by day 20.
 */
const candles = (count = 402) =>
  Array.from({ length: count }, (_, i) => ({
    openAt: new Date((Math.floor(NOW / DAY) - count + 1 + i) * DAY).toISOString(),
    openPrice: '100',
    highPrice: '100',
    lowPrice: i % 120 === 40 ? '80' : i > 0 && i % 40 === 0 ? '92' : '100',
    closePrice: '100',
    baseVolume: '1',
  }));
const market = { symbol: 'AAA-PERP', mark: known('100'), maintenanceMarginRate: known('0.05') } as VenueMarket;
const long10 = {
  symbol: 'AAA-PERP',
  side: 'long',
  size: '10',
  markPrice: '100',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '100',
  leverageBps: 100_000,
} as VenuePosition;
const stopAt95 = (remaining: string) =>
  ({
    symbol: 'AAA-PERP',
    side: 'sell',
    type: 'market',
    remaining,
    status: 'open',
    reduceOnly: true,
    trigger: { price: '95', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  }) as VenueOrder;

/** 200 of shared money: 150 free above the 50 that 10 at 100 has to keep. */
const mine: Counted = { owner: '0xaa', positions: [long10], openOrders: [], markets: [market], crossAvailable: '150' };
const open = (over: object = {}) =>
  ({
    do: 'open',
    market: 'AAA-PERP',
    side: 'long',
    size: { in: 'base', amount: '10' },
    kind: 'market',
    stop: 'none',
    target: 'none',
    ...over,
  }) as Draft;
const flip: Draft = { do: 'flip', market: 'AAA-PERP' };

const says = (one: Pick<Preview, 'size' | 'problems' | 'exits'>) => one as Preview;

function engine({ days = 402 }: { days?: number } = {}) {
  const state = { account: mine as Counted | null, preview: says({ size: '10', problems: [] }), days, cut: false };
  const reads = vi.fn(async (_market: string) =>
    state.cut
      ? { ok: false as const, reason: 'uncertain' as const, message: 'cut' }
      : { ok: true as const, data: { asOf, value: candles(state.days) } },
  );
  const lasting = createLasts({
    venue: () => ({ candles: reads }) as never,
    account: () => state.account,
    preview: () => state.preview,
    setting: () => ({ marginMode: 'cross', leverageBps: 100_000 }),
    front: () => 'AAA-PERP',
  });
  const after = async (draft: Draft) => {
    void lasting.count(draft);
    await vi.advanceTimersByTimeAsync(0);
    return lasting.lasts(draft);
  };
  return { ...lasting, state, reads, after };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  forgetAccountLasts();
  counted.asks = [];
  counted.hold = null;
});
afterEach(() => void vi.useRealTimers());

describe('how long the account would have lasted, for the new front', () => {
  // Catches: another number than today's review for the same account, or a stop that goes out with the order left out of it.
  // Catches: a reversal counted as one more order, and a stop on the whole position (the exchange writes size 0) that counts as none.
  it('turns the position for a reversal, and counts a stop on the whole of it', async () => {
    const one = engine();
    one.state.preview = says({ size: '20', problems: [], exits: { stop: '105', target: null } });
    expect(await one.after(flip)).toEqual({ now: { days: 54, over: false }, after: { days: 90, over: true }, of: 400 });
    expect((counted.asks[1] as ReplayAsk).account.held).toMatchObject([{ size: -(10n ** 19n), stops: [{ size: 10n ** 19n }] }]);
    one.state.account = { ...mine, openOrders: [stopAt95('0')] };
    one.state.preview = says({ size: '10', problems: [] });
    expect(await one.after(open({ stop: '95' }))).toMatchObject({ now: { days: 90, over: true }, after: { days: 90, over: true } });
  });

  // Catches: a number where nobody knows one.
  it('says nothing while a part of it isn’t known', async () => {
    const one = engine();
    expect(one.lasts(open())).toBeNull();
    one.state.preview = says({ size: '10', problems: [{ field: 'size', words: 'Too big.', weight: 'stops' }] });
    expect(await one.after(open())).toBeNull();
    one.state.preview = says({ size: null, problems: [] });
    expect(await one.after(open())).toBeNull();
    one.state.preview = says({ size: '10', problems: [] });
    one.state.account = null;
    expect(await one.after(open())).toBeNull();
    expect(one.reads).not.toHaveBeenCalled();
    expect(await engine({ days: 30 }).after(open())).toBeNull();
    forgetAccountLasts();
    one.state.account = mine;
    one.state.cut = true;
    expect(await one.after(open())).toBeNull();
    // the review asks again at once
    one.state.cut = false;
    expect(await one.after(open())).not.toBeNull();
  });

  // Catches: the answer about one order, account or hour shown for another.
  it('answers only for this draft, this account and prices of a moment ago', async () => {
    const one = engine();
    await one.after(open());
    expect(one.lasts(open())).not.toBeNull();
    expect(one.lasts(open({ stop: '95' }))).toBeNull();
    expect(one.lasts({ do: 'close', market: 'AAA-PERP', share: '1', kind: 'market' })).toBeNull();
    one.state.account = { ...mine, owner: '0xbb' };
    expect(one.lasts(open())).toBeNull();
    one.state.account = { ...mine, positions: [{ ...long10, size: '9' }] };
    expect(one.lasts(open())).toBeNull();
    one.state.account = mine;
    vi.setSystemTime(NOW + 200_000);
    expect(one.lasts(open())).toBeNull();
  });

  // Catches: a count for every key somebody presses, and one that is late taking the place of the newer one.
  // Catches: the first review of a freshly typed order without this line, because reading the past began only then.
  it('reads the past ahead, with the first draft in a market and before that has a size', async () => {
    const one = engine();
    one.state.preview = says({ size: null, problems: [{ field: 'size', words: 'Set a size.', weight: 'stops' }] });
    one.soon(open());
    one.soon(open({ stop: '95' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(one.reads).toHaveBeenCalledTimes(1);
    expect(counted.asks).toEqual([]);
    one.state.preview = says({ size: '10', problems: [] });
    expect(await one.after(open())).not.toBeNull();
    expect(one.reads).toHaveBeenCalledTimes(1);
  });

  // Catches: a list that works out an order for each of its markets reading the past of all of them, which uses up what the exchange
  // answers in a minute, so that the order somebody confirms is turned away.
  it('reads the past of the market somebody stands at, not of each market in a list', async () => {
    const one = engine();
    for (const market of ['BBB-PERP', 'CCC-PERP', 'AAA-PERP', 'DDD-PERP']) one.shown(open({ market }));
    await vi.advanceTimersByTimeAsync(0);
    // the account stands in AAA already, so its past is the only one
    expect(one.reads.mock.calls.map(([market]) => market)).toEqual(['AAA-PERP']);
  });

  // Catches: a draft previewed without cover missing the cache when Review adds cover: 'as meant', or a reduce-only close running a replay.
  it('reuses the cached count across cover: "as meant" when effective order matches, and skips closesOnly', async () => {
    const one = engine();
    await one.after(open());
    expect(one.lasts(open({ cover: 'as meant' }))).toEqual(expect.objectContaining({ of: 400 }));
    expect(await one.after(open({ closesOnly: true }))).toBeNull();
    expect(counted.asks).toHaveLength(2);
  });

  // Catches: a review that stalls waiting for an optional historical replay, or loses a count that finished while typing or during review.
  it('never delays a review once it answers, while surfacing counts that finished ahead or in parallel', async () => {
    const one = engine();
    // Already warmed while typing: available at 0 ms when review resolves.
    one.soon(open());
    await vi.advanceTimersByTimeAsync(400);
    const opened = vi.fn();
    void one.beside(open(), Promise.resolve({ id: 'r' })).then((answer) => opened(answer, one.lasts(open())));
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toHaveBeenCalledWith({ id: 'r' }, expect.objectContaining({ of: 400 }));

    // Still running when review finishes: resolves immediately without a 300 ms stall.
    counted.hold = new Promise(() => {});
    const fast = vi.fn();
    void one.beside(open({ stop: '95' }), Promise.resolve({ id: 's' })).then(fast);
    await vi.advanceTimersByTimeAsync(0);
    expect(fast).toHaveBeenCalledWith({ id: 's' });

    const no = vi.fn();
    void one.beside(open({ stop: '96' }), Promise.resolve({ refused: 'x', words: 'No.' })).then(no);
    await vi.advanceTimersByTimeAsync(0);
    expect(no).toHaveBeenCalledWith({ refused: 'x', words: 'No.' });
  });
});
