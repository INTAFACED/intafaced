import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pack } from '../../features/trade/take/code';
import type { BestRead } from '../../features/trade/take/plan';
import { claimOf, runsOf } from '../../features/trade/take/record';
import type { AccountRecord, VenueFill, VenueMarket, VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { dropSharedTrade } from '../../shared/shared-trade';
import type { TakeHow } from '../plug/shared';
import type { Reading } from './services';
import { createShared, type SharedDeps } from './shared';
import type { Answer, Store } from './store';

const THEM = '0x00000000000000000000000000000000000000aa';
const ME = '0x00000000000000000000000000000000000000bb';
const MARKET = 'ZZZ-PERP';
const T0 = Date.parse('2026-12-20T10:00:00.000Z');
const cut = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };

const fill = (minute: number, side: 'buy' | 'sell', amount: string, price: string, positionBefore: string): VenueFill => ({
  fillId: `${minute}:${side}:${price}`,
  venueClientOrderId: null,
  symbol: MARKET,
  side,
  price,
  amount,
  role: 'taker',
  venueFee: '1',
  builderFee: '0.5',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: new Date(T0 + minute * 60_000).toISOString(),
  positionBefore,
});
const position = (side: 'long' | 'short', size: string, symbol = MARKET) =>
  ({ symbol, side, size, entryPrice: '100', liquidationPrice: { known: true, value: '60' } }) as VenuePosition;
const exit = (role: 'stop_loss' | 'take_profit', price: string) =>
  ({
    symbol: MARKET,
    side: 'sell',
    reduceOnly: true,
    remaining: '4',
    trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
  }) as VenueOrder;

/** They bought 2 at 100 and 2 at 102: 4 at 101 on average, with a stop at 90 and a target at 130. */
const OPENED = [fill(0, 'buy', '2', '100', '0'), fill(0, 'buy', '2', '102', '2')];
const LINK = `https://app.example/trade/futures#take=${pack(claimOf(runsOf(OPENED, MARKET)[0]!, { venue: 'v', owner: THEM }))}`;

/** The exchange with their record and mine, and one reader's page of the app. */
function world(symbol = MARKET) {
  const state = {
    step: null as 'sign-in' | 'verify' | null,
    venueId: 'v' as string | null,
    owner: ME as string | null,
    theirs: {
      fills: OPENED,
      positions: [position('long', '4')],
      openOrders: [exit('stop_loss', '90'), exit('take_profit', '130')],
    } as AccountRecord,
    mine: [] as VenuePosition[] | null,
    bid: '101.9',
    ask: '102',
    dead: new Set<'record' | 'price' | 'mine'>(),
    /** What happens at the exchange while everything is read again. */
    meanwhile: () => undefined as void,
    fresh: [] as boolean[],
  };
  const best = (): BestRead => ({
    venueId: 'v',
    value: { symbol, bid: state.bid, ask: state.ask },
    asOf: new Date(T0).toISOString(),
    slippageCapBps: { known: false },
  });
  const market = { symbol, tickSize: '0.1', lotSize: '0.001', mark: { known: false } } as VenueMarket;
  const venue = {
    status: async () => ({ ok: true, data: { enabled: true, available: true, venue: { id: 'v' } } }),
    fills: async () => (state.dead.has('record') ? cut : { ok: true, data: { value: state.theirs.fills } }),
    recordOf: async (_owner: string, _since: string, fresh: boolean) => {
      if (fresh) state.meanwhile();
      state.fresh.push(fresh);
      return state.dead.has('record') ? cut : { ok: true, data: state.theirs };
    },
    bestPrices: async () => (state.dead.has('price') ? cut : { ok: true, data: best() }),
    positions: async () => (state.dead.has('mine') ? cut : { ok: true, data: { value: state.mine ?? [] } }),
  };
  const store = <T>(read: () => T): Store<T> => ({ read, watch: () => () => undefined });
  /** Each read is asked once and again by `look`, as the app does it every few seconds. */
  const reads = new Map<string, { now: Reading<unknown>; again: () => Promise<void> }>();
  const read = ((key: string, load: (signal: AbortSignal) => Promise<{ ok: boolean; data?: unknown }>) => {
    const one = reads.get(key) ?? {
      now: { data: null, failure: null, at: 0 } as Reading<unknown>,
      async again() {
        const answer = await load(new AbortController().signal);
        one.now = answer.ok ? { data: answer.data, failure: null, at: T0 } : { ...one.now, failure: cut };
      },
    };
    reads.set(key, one);
    return store(() => one.now);
  }) as SharedDeps['read'];
  const deps: SharedDeps = {
    step: store(() => state.step),
    venue: () => venue as never,
    venueId: store(() => state.venueId),
    owner: store(() => (state.owner === null ? { address: null, unknown: false } : { address: state.owner, unknown: false })),
    markets: () => ({ value: [market], at: T0 }),
    positions: (): Answer<VenuePosition[]> =>
      state.mine === null ? { missing: 'unread', why: 'no answer' } : { value: state.mine, at: T0 },
    best: () => store(() => ({ data: state.dead.has('price') ? null : best(), failure: state.dead.has('price') ? cut : null, at: T0 })),
    read,
  };
  const page = createShared(deps);
  const look = async (link = LINK) => {
    page.trade(link).read();
    for (const one of reads.values()) await one.again();
    return page.trade(link).read();
  };
  const taking = async () => {
    const now = await look();
    return 'value' in now ? now.value.taking : null;
  };
  return { state, page, look, taking };
}
const HOW: TakeHow = { risk: '25' };

let w: ReturnType<typeof world>;
beforeEach(() => {
  vi.stubGlobal('location', { origin: 'https://app.example' });
  w = world();
  dropSharedTrade();
});

describe('a shared trade', () => {
  // Catches: the link's own numbers shown as the exchange's, and a changed or foreign link shown at all.
  it('is shown from the exchange’s record only, and a link that isn’t on it says why there is nothing', async () => {
    expect(w.page.trade(LINK).read()).toEqual({ is: 'loading' });
    expect(await w.look()).toMatchObject({
      is: 'known',
      value: { market: MARKET, side: 'long', size: '4', entry: '101', openedAt: T0, closedAt: null, target: '130', gotOut: false },
    });
    const claim = claimOf(runsOf(OPENED, MARKET)[0]!, { venue: 'v', owner: THEM });
    const changed = await w.look(pack({ ...claim, entry: '80' }));
    expect(changed).toEqual({ is: 'unknown', why: expect.stringContaining('isn’t the trade on record') });
    expect(await w.look(pack({ ...claim, venue: 'another' }))).toEqual({ is: 'unknown', why: 'Market not supported.' });
    expect(await w.look('nonsense')).toEqual({ is: 'unknown', why: expect.stringContaining('isn’t the trade on record') });
  });

  // Catches: somebody else's account looked up by a visitor, who is told nothing about what to do.
  it('is for a person who signed in and confirmed their email', async () => {
    w.state.step = 'sign-in';
    expect(await w.look()).toMatchObject({ is: 'unknown', why: expect.stringContaining('Sign in') });
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_unread' });
    w.state.step = 'verify';
    expect(await w.look()).toMatchObject({ is: 'unknown', why: expect.stringContaining('Confirm your email') });
    expect(w.state.fresh).toEqual([]);
  });

  // Catches: a trade that has ended offered as if it still ran, and its loss left out.
  it('says how it ended, and can’t be taken any more', async () => {
    w.state.theirs = { fills: [...OPENED, fill(9, 'sell', '4', '96', '4')], positions: [], openOrders: [] };
    const now = await w.look();
    // Out at 96 instead of 101: 20 lost, and 4.5 in fees, of the 404 it cost.
    expect(now).toMatchObject({ value: { closedAt: T0 + 540_000, exit: '96', afterFees: true, gotOut: true, taking: { is: 'no' } } });
    expect('value' in now && Number(now.value.result)).toBeCloseTo(-24.5 / 404, 12);
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_over' });
    expect(await w.taking()).not.toHaveProperty('own');
    w.state.owner = THEM;
    expect(await w.taking()).toMatchObject({ is: 'no', own: true });
  });
});

describe('taking it', () => {
  // Catches: another size, stop or target than theirs in the review, or a worst price past which it is another trade.
  it('makes an ordinary draft with their stop and target, sized by what it may lose, never past a quarter of the way', async () => {
    await w.look();
    // To the stop it is 11 and to the target 29: a quarter of 11 is 2.75, and 103.75 comes down to the step of 0.1.
    const draft = {
      do: 'open',
      market: MARKET,
      side: 'long',
      size: { in: 'risk', amount: '25' },
      kind: 'market',
      price: '103.7',
      stop: '90',
      target: '130',
    };
    expect(await w.taking()).toEqual({ is: 'open', worst: '103.7', needsStop: false });
    expect(w.page.draft(LINK, HOW)).toEqual(draft);
    expect(await w.page.take(LINK, HOW)).toEqual(draft);
    // A stop of the reader's own never replaces theirs.
    expect(await w.page.take(LINK, { risk: '25', stop: '60' })).toEqual(draft);
    expect(w.state.fresh.filter(Boolean)).toHaveLength(2);
  });

  // Catches: a trade offered after it has run or nearly failed.
  it('is refused in words once the price has left the quarter, on either side', async () => {
    for (const [bid, ask] of [
      ['103.7', '103.8'],
      ['98.1', '98.2'],
    ] as const) {
      Object.assign(w.state, { bid, ask });
      expect(await w.taking()).toEqual({ is: 'no', words: expect.stringContaining('Too late') });
      expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_too_late' });
    }
    Object.assign(w.state, { bid: '103.6', ask: '103.7' });
    expect(await w.taking()).toMatchObject({ is: 'open', worst: '103.7' });
  });

  // Catches: a trade of somebody without a stop taken without one, or with a stop so near that it is another trade.
  it('asks the reader for a stop when theirs shows none, and holds it to the same quarter', async () => {
    w.state.theirs = { ...w.state.theirs, openOrders: [exit('take_profit', '130')] };
    // Only the target says how far is too far: a quarter of 29 is 7.25.
    expect(await w.taking()).toEqual({ is: 'open', worst: '108.2', needsStop: true });
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_needs_stop' });
    expect(await w.page.take(LINK, { risk: '25', stop: 'abc' })).toMatchObject({ refused: 'trade.exit.not_number' });
    // 101 to 98 is 3, and the ask of 102 stands 1 above the entry: more than a quarter of 3.
    expect(await w.page.take(LINK, { risk: '25', stop: '98' })).toMatchObject({
      refused: 'next.shared_stop_near',
      words: 'Set your stop loss further below their entry, 101.',
    });
    // 101 to 95 is 6, and a quarter of it is 1.5.
    expect(await w.page.take(LINK, { risk: '25', stop: '95' })).toMatchObject({ price: '102.5', stop: '95', target: '130' });
    w.state.theirs = { ...w.state.theirs, openOrders: [] };
    expect(await w.taking()).toEqual({ is: 'open', worst: null, needsStop: true });
  });

  // Catches: an own trade doubled, or a permission asked for beside it that changes nothing; an order into a position that is there, and
  // "you hold nothing" said of an account nobody read.
  it('is refused for one’s own trade, beside a position in that market, without a wallet and while the account can’t be read', async () => {
    w.state.owner = THEM;
    expect(await w.taking()).toEqual({ is: 'no', words: 'This is your own trade.', own: true });
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_own' });
    w.state.owner = null;
    expect(await w.taking()).toMatchObject({ is: 'no' });
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.no_wallet' });
    w.state.owner = ME;
    w.state.mine = [position('short', '1')];
    expect(await w.taking()).toEqual({ is: 'no', words: 'You can’t copy this trade while your ZZZ position is open.' });
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_held' });
    w.state.mine = null;
    expect(await w.taking()).toEqual({ is: 'no', words: expect.stringContaining('can’t be read') });
    w.state.mine = [position('long', '1', 'BTC-PERP')];
    expect(await w.taking()).toMatchObject({ is: 'open' });
  });

  // Catches: a review of what stood on the screen a moment ago, after they moved their stop, added, or left.
  it('reads everything again first, and is refused when anything changed or can’t be read', async () => {
    const before = w.state.theirs;
    for (const change of [
      { openOrders: [exit('stop_loss', '95'), exit('take_profit', '130')] },
      { openOrders: [exit('stop_loss', '90')] },
      { fills: [...OPENED, fill(5, 'buy', '1', '101', '4')], positions: [position('long', '5')] },
      { fills: [...OPENED, fill(5, 'sell', '4', '101', '4')], positions: [] },
    ]) {
      w.state.theirs = before;
      w.state.meanwhile = () => undefined;
      await w.look();
      w.state.meanwhile = () => void (w.state.theirs = { ...before, ...change });
      expect(await w.page.take(LINK, HOW), JSON.stringify(change)).toMatchObject({ refused: 'next.shared_changed' });
    }
    w.state.theirs = before;
    w.state.meanwhile = () => undefined;
    await w.look();
    w.state.meanwhile = () => void (w.state.mine = [position('long', '1')]);
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_held' });
    w.state.mine = [];
    w.state.meanwhile = () => void (w.state.owner = THEM);
    expect(await w.page.take(LINK, HOW)).toMatchObject({ refused: 'next.shared_changed' });
    w.state.owner = ME;
    w.state.meanwhile = () => undefined;
    for (const one of ['record', 'price', 'mine'] as const) {
      w.state.dead = new Set([one]);
      expect(await w.page.take(LINK, HOW), one).toMatchObject({ refused: 'next.shared_unread' });
    }
  });
});

describe('a link that names nobody', () => {
  const plain = (more: object = {}) => w.page.plain({ market: MARKET, side: 'long', entry: '101', stop: '90', target: '130', ...more })!;

  // Catches: anything of the account in the link, or a trade shown as if the exchange had confirmed it.
  it('opens on Home and says only what it holds, and never asks for anybody’s record', async () => {
    expect(plain()).toBe('https://app.example/home#take=i1~ZZZ-PERP~long~101~90~130');
    expect(await w.look(plain())).toMatchObject({
      is: 'known',
      value: {
        market: MARKET,
        side: 'long',
        entry: '101',
        onRecord: false,
        size: null,
        openedAt: null,
        closedAt: null,
        result: null,
        target: '130',
      },
    });
    expect(w.state.fresh).toEqual([]);
    expect(w.page.plain({ market: MARKET, side: 'long', entry: '0', stop: null, target: null })).toBeNull();
    expect(await w.look(`${plain()}~5000`)).toEqual({ is: 'unknown', why: expect.stringContaining('changed or cut short') });
    expect(await w.look(plain({ market: 'QQQ-PERP' }))).toEqual({ is: 'unknown', why: 'Market not supported.' });
  });

  // Catches: an order out of a link that is larger, runs further, or goes without the stop.
  it('is taken by the same rules: sized by what the reader can lose, with that stop, never past a quarter of the way', async () => {
    await w.look(plain());
    const draft = {
      do: 'open',
      market: MARKET,
      side: 'long',
      size: { in: 'risk', amount: '25' },
      kind: 'market',
      price: '103.7',
      leverage: '5',
      stop: '90',
      target: '130',
    };
    expect(w.page.draft(plain(), { ...HOW, leverage: '5' })).toEqual(draft);
    expect(await w.page.take(plain(), { ...HOW, leverage: '5' })).toEqual(draft);
    Object.assign(w.state, { bid: '103.7', ask: '103.8' });
    expect(await w.page.take(plain(), HOW)).toMatchObject({ refused: 'next.shared_too_late' });
    Object.assign(w.state, { bid: '101.9', ask: '102' });
    for (const stop of ['101', '105']) {
      await w.look(plain({ stop }));
      expect(await w.page.take(plain({ stop }), HOW), stop).toMatchObject({ refused: 'next.shared_stop_at_entry' });
    }
    await w.look(plain({ stop: null }));
    expect(await w.page.take(plain({ stop: null }), HOW)).toMatchObject({ refused: 'next.shared_needs_stop' });
    expect(await w.page.take(plain({ stop: null }), { ...HOW, stop: '90' })).toMatchObject({
      stop: '90',
      size: { in: 'risk', amount: '25' },
    });
  });

  // Catches: a visitor who sees nothing at all, and an order for somebody who may not trade yet.
  it('is seen by a visitor, who is told what to do before it can be taken', async () => {
    w.state.step = 'sign-in';
    expect(await w.look(plain())).toMatchObject({ value: { entry: '101', taking: { is: 'no', words: 'Sign in to review this trade.' } } });
    expect(await w.page.take(plain(), HOW)).toHaveProperty('refused');
    w.state.step = 'verify';
    expect(await w.look(plain())).toMatchObject({ value: { taking: { is: 'no', words: 'Confirm your email to review this trade.' } } });
    expect(await w.page.take(plain(), HOW)).toHaveProperty('refused');
  });

  // Catches “a ETH position” on the link or a different refusal when the reader tries to copy it.
  it('names the open ETH position in both refusals', async () => {
    w = world('ETH-PERP');
    w.state.mine = [position('short', '1', 'ETH-PERP')];
    const link = plain({ market: 'ETH-PERP' });
    const words = 'You can’t copy this trade while your ETH position is open.';
    expect(await w.look(link)).toMatchObject({ value: { taking: { is: 'no', words } } });
    expect(await w.page.take(link, HOW)).toMatchObject({ refused: 'next.shared_held', words });
  });

  // Catches: a second trade on top of one that is there, and a review made of a price or an account that nobody could read.
  it('is refused beside a trade in that market, and while the price or the account can’t be read again', async () => {
    await w.look(plain());
    w.state.meanwhile = () => undefined;
    w.state.mine = [position('long', '1')];
    expect(await w.page.take(plain(), HOW)).toMatchObject({ refused: 'next.shared_held' });
    w.state.mine = [];
    for (const one of ['price', 'mine'] as const) {
      w.state.dead = new Set([one]);
      expect(await w.page.take(plain(), HOW), one).toMatchObject({ refused: 'next.shared_unread' });
    }
  });
});

// Catches: a link to another trade than the one that was pressed, or a dead button for a trade the record no longer holds.
