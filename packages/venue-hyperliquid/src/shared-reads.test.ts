import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOX_WEIGHT_BUDGET, type VenueLane } from './budget.js';
import { READ_FRESH_MS, type FetchLike, type Json } from './core.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

const NOW = Date.parse('2026-12-27T00:00:00.000Z');

class Probe extends HyperliquidTestnetUserVenue {
  read(body: Record<string, Json>) {
    return this.info(body);
  }
  forget(users: readonly string[] = ['0xa'], actionType?: string) {
    this.forgetReads(users, actionType);
  }
}

function setup(shareReads: boolean, answers: number[] = []) {
  let now = Date.parse('2026-11-25T12:00:00.000Z');
  const calls: string[] = [];
  const pending: Array<() => void> = [];
  let hold = false;
  const fetch: FetchLike = async (_url, init) => {
    calls.push(String((JSON.parse(init.body) as { type: string }).type));
    if (hold) await new Promise<void>((r) => pending.push(r));
    const status = answers.shift() ?? 200;
    return { ok: status === 200, status, text: async () => JSON.stringify({ n: calls.length }) };
  };
  const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(now), timeoutMs: 5_000, shareReads });
  return {
    venue,
    calls,
    tick: (ms: number) => (now += ms),
    holdReads: () => (hold = true),
    release: () => pending.splice(0).forEach((r) => r()),
  };
}

describe('shared venue reads', () => {
  it("a signed action drops its own accounts' kept answers, and a read of them begun before it is not kept after it", async () => {
    const s = setup(true);
    await s.venue.read({ type: 'openOrders', user: '0xa' });
    s.venue.forget();
    await s.venue.read({ type: 'openOrders', user: '0xa' });
    expect(s.calls).toHaveLength(2);
    s.holdReads();
    const before = s.venue.read({ type: 'frontendOpenOrders', user: '0xa' });
    await Promise.resolve();
    s.venue.forget();
    s.release();
    await before;
    s.release();
    const after = s.venue.read({ type: 'frontendOpenOrders', user: '0xa' });
    await Promise.resolve();
    s.release();
    await after;
    expect(s.calls.filter((c) => c === 'frontendOpenOrders')).toHaveLength(2);
  });

  it("an order or a cancel re-reads only the account's orders, positions, balances and fills; any other action also re-reads the rare read it changes", async () => {
    const s = setup(true);
    const rare = ['userFees', 'maxBuilderFee', 'extraAgents', 'activeAssetData'];
    const often = [
      'frontendOpenOrders',
      'clearinghouseState',
      'spotClearinghouseState',
      'userFillsByTime',
      'userTwapSliceFillsByTime',
      'historicalOrders',
    ];
    const history = ['portfolio', 'userFunding', 'userNonFundingLedgerUpdates'];
    const readAll = async () => {
      for (const type of [...rare, ...often, ...history]) await s.venue.read({ type, user: '0xa' });
    };
    await readAll();
    for (const action of ['order', 'cancel', 'cancelByCloid', 'modify', 'batchModify', 'scheduleCancel', 'twapOrder', 'twapCancel']) {
      s.calls.length = 0;
      s.venue.forget(['0xA'], action);
      await readAll();
      expect(s.calls, action).toEqual(often);
    }
    for (const [action, changes] of [
      ['updateLeverage', ['activeAssetData']],
      ['updateIsolatedMargin', ['activeAssetData']],
      ['usdClassTransfer', []],
      ['usdSend', []],
      ['spotSend', []],
      ['withdraw3', []],
      ['tokenDelegate', rare],
      [undefined, rare],
    ] as const) {
      s.calls.length = 0;
      s.venue.forget(['0xa'], action);
      await readAll();
      expect(s.calls, String(action)).toEqual([...rare.filter((t) => (changes as readonly string[]).includes(t)), ...often, ...history]);
    }
    // Catches: starting a trading session making the desk read the whole account again, which spends the room two closes need.
    for (const [approval, change] of [
      ['approveAgent', 'extraAgents'],
      ['approveBuilderFee', 'maxBuilderFee'],
    ] as const) {
      s.calls.length = 0;
      s.venue.forget(['0xa'], approval);
      await readAll();
      expect(s.calls, approval).toEqual([change]);
    }
  });

  it('a fee or leverage read in flight across an order is kept; one in flight across a leverage change is not (#11041)', async () => {
    const s = setup(true);
    s.holdReads();
    const across = s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    await Promise.resolve();
    s.venue.forget(['0xa'], 'order');
    s.release();
    await across;
    await s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    expect(s.calls).toEqual(['activeAssetData']);
    s.holdReads();
    s.tick(READ_FRESH_MS.rare);
    const changed = s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    await Promise.resolve();
    s.venue.forget(['0xa'], 'updateLeverage');
    s.release();
    await changed;
    const after = s.venue.read({ type: 'activeAssetData', user: '0xa', coin: 'BTC' });
    await Promise.resolve();
    s.release();
    await after;
    expect(s.calls).toEqual(['activeAssetData', 'activeAssetData', 'activeAssetData']);
  });
});

describe("an order's reads when the page has spent the room", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: a cancel that joins the page's own read of the same open orders while that read waits for room, so the old stop rests for seconds more beside the new one; the budget's tests see one read at a time, and types see two equal reads.
  it.each(['order', 'exit'] as const)(
    'a cancel reads the open orders at once, though the page waits for the same read: %s',
    async (sends) => {
      vi.useFakeTimers({ now: Date.parse('2026-12-20T00:00:00.000Z') });
      let lane: VenueLane = 'person';
      const sent: string[] = [];
      const fetch: FetchLike = async (_url, init) => {
        sent.push(`${lane} ${String((JSON.parse(init.body) as { type: string }).type)}`);
        return { ok: true, status: 200, text: async () => '[]' };
      };
      const venue = new Probe({
        appEnv: 'test',
        fetch,
        shareReads: true,
        lane: () => lane,
        budget: { limit: 100, background: 40, backgroundFloor: 20, orderFloor: 0, [`${sends}Floor`]: 20, perAccount: 60, waitMs: 8_000 },
      });
      await venue.read({ type: 'userFees', user: '0xa' });
      await vi.advanceTimersByTimeAsync(55_000);
      for (const type of ['maxBuilderFee', 'extraAgents']) await venue.read({ type, user: '0xa' });
      let pageAnswered = false;
      const page = venue.read({ type: 'frontendOpenOrders', user: '0xa' }).then(() => (pageAnswered = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveLength(3);
      lane = sends;
      void venue.read({ type: 'frontendOpenOrders', user: '0xa' });
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.slice(3)).toEqual([`${sends} frontendOpenOrders`]);
      expect(pageAnswered).toBe(false);
      lane = 'person';
      await vi.advanceTimersByTimeAsync(8_000);
      await page;
      expect(pageAnswered).toBe(true);
    },
  );
});

describe('many long histories at once', () => {
  /** External: Hyperliquid's limit for one internet address, and what a history weighs there: 20, and 1 more per 20 entries. */
  const LIMIT = 1_200;

  beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-27T00:00:00.000Z') }));
  afterEach(() => vi.useRealTimers());

  function exchange(entries: number) {
    let lane: VenueLane = 'person';
    const pending: (() => void)[] = [];
    const counted: { readonly atMs: number; readonly type: string; readonly weight: number }[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { type } = JSON.parse(init.body) as { type: string };
      const list = type === 'userFillsByTime' ? entries : 0;
      counted.push({ atMs: Date.now(), type, weight: (type === 'clearinghouseState' ? 2 : 20) + Math.floor(list / 20) });
      await new Promise<void>((r) => pending.push(r));
      return { ok: true, status: 200, text: async () => JSON.stringify(Array.from({ length: list }, () => 0)) };
    };
    const venue = new Probe({ appEnv: 'test', fetch, shareReads: true, lane: () => lane, budget: BOX_WEIGHT_BUDGET });
    const read = (as: VenueLane, type: string, user: string) => {
      lane = as;
      return venue.read({ type, user }).then(
        () => 'answered',
        () => 'refused',
      );
    };
    /** Answers what was asked, and what is asked because of that, until nothing is asked any more. */
    const answer = async () => {
      await vi.advanceTimersByTimeAsync(0);
      while (pending.length > 0) {
        for (const go of pending.splice(0)) go();
        await vi.advanceTimersByTimeAsync(100);
      }
    };
    const inAMinute = () => counted.filter(({ atMs }) => atMs > Date.now() - 60_000).reduce((a, { weight }) => a + weight, 0);
    return { read, answer, counted, inAMinute };
  }

  // Catches: more weight spent in a minute than the exchange allows, so that it answers nobody for a while, an order least of all:
  // each history was counted as a short one until its answer came.
  it('never cost more than the exchange allows, and an order, a close or a stop goes before them all', async () => {
    const { read, answer, counted, inAMinute } = exchange(2_000);
    const histories = Array.from({ length: 11 }, (_, i) => read('person', 'userFillsByTime', `0xf${i}`));
    await vi.advanceTimersByTimeAsync(0);
    const before = counted.length;
    const orders = ['frontendOpenOrders', 'clearinghouseState', 'orderStatus'].map((type) => read('order', type, '0xa'));
    await vi.advanceTimersByTimeAsync(0);
    expect(counted.slice(before).map(({ type }) => type)).toEqual(['frontendOpenOrders', 'clearinghouseState', 'orderStatus']);
    await answer();
    expect(await Promise.all(orders)).toEqual(['answered', 'answered', 'answered']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(inAMinute()).toBeLessThanOrEqual(LIMIT);
    const late = read('order', 'frontendOpenOrders', '0xb');
    await answer();
    expect(await late).toBe('answered');
    // Those that found no room say so and are read when asked again.
    const first = await Promise.all(histories);
    expect(first.filter((said) => said === 'answered').length).toBeGreaterThanOrEqual(6);
    await vi.advanceTimersByTimeAsync(60_000);
    const again = first.flatMap((said, i) => (said === 'refused' ? [read('person', 'userFillsByTime', `0xf${i}`)] : []));
    await answer();
    expect(new Set(await Promise.all(again))).toEqual(new Set(['answered']));
  });

  // Catches: people refused for what a history could have cost and didn't, or our own margin watch starved by them.
  it('that turn out short are all read soon after one another, and a job of our own beside them too', async () => {
    const { read, answer, inAMinute } = exchange(10);
    const histories = Array.from({ length: 24 }, (_, i) => read('person', 'userFillsByTime', `0xf${i}`));
    const watch = read('watch', 'clearinghouseState', '0xa');
    const startedMs = Date.now();
    await answer();
    expect(Date.now() - startedMs).toBeLessThan(1_000);
    expect(new Set(await Promise.all([...histories, watch]))).toEqual(new Set(['answered']));
    expect(inAMinute()).toBe(24 * 20 + 2);
  });

  // Catches: the margin watch kept from looking by lists that are still open.
  it('leave orders and the margin watch their room while they are open', async () => {
    const open = exchange(2_000);
    const histories = Array.from({ length: 7 }, (_, i) => open.read('person', 'userFillsByTime', `0xf${i}`));
    const orders = Array.from({ length: 4 }, (_, i) => open.read('order', 'frontendOpenOrders', `0xe${i}`));
    await vi.advanceTimersByTimeAsync(8_000);
    const before = open.counted.length;
    const watch = open.read('watch', 'clearinghouseState', '0xc');
    await vi.advanceTimersByTimeAsync(0);
    expect(open.counted.slice(before).map(({ type }) => type)).toEqual(['clearinghouseState']);
    await open.answer();
    await Promise.all([...histories, ...orders, watch]);
    expect(open.inAMinute()).toBeLessThanOrEqual(LIMIT);
  });

  // Catches: our own jobs that spend at once what people need. The last list may go over by its length, and no further.
  it('of our own jobs stay within the share those have, but for the length of one', async () => {
    const { read, answer, inAMinute } = exchange(2_000);
    const lists = Array.from({ length: 7 }, (_, i) => read('background', 'userFillsByTime', `0xb${i}`));
    await answer();
    await vi.advanceTimersByTimeAsync(10_000);
    await answer();
    await Promise.all(lists);
    expect(inAMinute()).toBeLessThanOrEqual(BOX_WEIGHT_BUDGET.background + 100);
  });
});

// Catches: one person's long history that the exchange refuses, and a close of somebody else that waits ten seconds for it.
describe('after the exchange refused a read for its rate', () => {
  it.each(['order', 'exit'] as const)('a close still reads what it needs at once, and everybody else waits: %s', async (sends) => {
    let lane: VenueLane = 'person';
    const sent: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { type } = JSON.parse(init.body) as { type: string };
      sent.push(type);
      const status = type === 'spotClearinghouseState' ? 429 : 200;
      return { ok: status === 200, status, text: async () => '[]' };
    };
    const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(NOW), lane: () => lane, budget: BOX_WEIGHT_BUDGET });
    const read = (as: VenueLane, type: string) => (
      (lane = as),
      venue.read({ type, user: '0xa' }).then(
        () => 'answered',
        () => 'held',
      )
    );
    expect(await read('person', 'spotClearinghouseState')).toBe('held');
    expect(await read(sends, 'frontendOpenOrders')).toBe('answered');
    expect(await read('person', 'clearinghouseState')).toBe('held');
    expect(sent).toEqual(['spotClearinghouseState', 'frontendOpenOrders']);
  });

  // Catches: everybody's balances, positions and orders standing still for ten seconds and more, because the exchange refused one person's long history.
  it("one person's history holds up nobody's balances, positions or open orders, only the long lists", async () => {
    let now = NOW;
    let refuses = 'historicalOrders';
    const sent: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { type, user } = JSON.parse(init.body) as { type: string; user?: string };
      sent.push(user === undefined ? type : `${type} ${user.slice(-1)}`);
      const status = type === refuses ? 429 : 200;
      const answers: Record<string, unknown> = {
        clearinghouseState: {
          marginSummary: { accountValue: '125.5', totalNtlPos: '0', totalRawUsd: '125.5', totalMarginUsed: '0' },
          crossMaintenanceMarginUsed: '0',
          withdrawable: '125.5',
          assetPositions: [],
          time: now,
        },
        spotClearinghouseState: { balances: [{ coin: 'USDC', token: 0, total: '40', hold: '10', entryNtl: '0' }] },
        userAbstraction: 'default',
        meta: { universe: [] },
        spotMeta: { universe: [], tokens: [] },
      };
      return { ok: status === 200, status, text: async () => JSON.stringify(status === 200 ? (answers[type] ?? []) : null) };
    };
    const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(now), lane: () => 'person', budget: BOX_WEIGHT_BUDGET });
    const of = (who: string) => ({ venueId: venue.venue.id, owner: `0x${who.repeat(40)}`, subAccount: null });
    const look = (who: string) => Promise.allSettled([venue.balances(of(who)), venue.positions(of(who)), venue.openOrders(of(who))]);
    const states = async (who: string) => (await look(who)).map(({ status }) => status);

    await expect(venue.orderHistory(of('a'))).rejects.toMatchObject({ name: 'VenueReadsHeldError' });
    expect(await states('b')).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect((await venue.balances(of('b'))).value).toContainEqual(
      expect.objectContaining({ asset: 'USDC', total: 40_000_000_000_000_000_000n }),
    );
    expect(await states('a')).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);

    // The address has to rest from the long ones, whoever asks for them.
    const before = sent.length;
    await expect(venue.orderHistory(of('b'))).rejects.toMatchObject({ name: 'VenueReadsHeldError' });
    await expect(venue.fills(of('b'), new Date(NOW - 1_000))).rejects.toMatchObject({ name: 'VenueReadsHeldError' });
    expect(sent).toHaveLength(before);

    // The address has nothing left at all: now everything waits, and a balance is refused, never told as nothing.
    refuses = 'clearinghouseState';
    expect(await states('b')).toContain('rejected');
    const asked = sent.length;
    await expect(venue.balances(of('a'))).rejects.toMatchObject({ name: 'VenueReadsHeldError' });
    expect(sent).toHaveLength(asked);

    refuses = '';
    now += 10_000;
    expect(await states('a')).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect((await venue.orderHistory(of('b'))).value).toEqual([]);
  });
});

describe('what pages ask for while more people come than the minute has room for', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Two people come every second, whose open orders go before the balance of somebody who is already there. */
  async function crowd(seconds: number) {
    const start = Date.parse('2026-12-27T00:00:00.000Z');
    vi.setSystemTime(start);
    const fetch: FetchLike = async () => ({ ok: true, status: 200, text: async () => '[]' });
    const venue = new Probe({
      appEnv: 'test',
      fetch,
      clock: () => new Date(),
      shareReads: true,
      budget: { ...BOX_WEIGHT_BUDGET, waitMs: 0 },
      lane: () => 'person',
      warn: () => {},
    });
    const seen: Record<string, number[]> = { balance: [], orders: [] };
    const ask = async (name: string, body: Record<string, Json>) => {
      await venue.read(body).then(
        () => seen[name]?.push((Date.now() - start) / 1_000),
        () => {},
      );
    };
    for (let s = 0; s < seconds; s += 1) {
      for (const n of [1, 2]) await ask('orders', { type: 'frontendOpenOrders', user: `0xnew${s}-${n}` });
      if (s % 3 === 0) await ask('balance', { type: 'clearinghouseState', user: '0xa' });
      await vi.advanceTimersByTimeAsync(1_000);
    }
    return seen;
  }

  // Catches: a page whose balance never comes, because something that goes before it asks again every second.
  it('is never overtaken for long: the balance of somebody who is there comes between what the newcomers need', async () => {
    const { balance = [], orders = [] } = await crowd(240);
    const gaps = balance.map((at, n) => at - (balance[n - 1] ?? 0));
    expect(orders.length).toBeGreaterThan(130);
    expect(Math.max(...gaps, 240 - (balance.at(-1) ?? 0))).toBeLessThan(15);
  });

  // Catches: half of somebody's money read and too old again by the time the other half had its turn, over and over, so that no balance ever came.
  it('reads both halves of somebody’s money in the same moment', async () => {
    const start = Date.parse('2026-12-27T00:00:00.000Z');
    vi.setSystemTime(start);
    const sent: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { type, user } = JSON.parse(init.body) as { type: string; user: string };
      if (type !== 'userAbstraction') sent.push(`${(Date.now() - start) / 1_000} ${user}`);
      return { ok: true, status: 200, text: async () => '{}' };
    };
    const budget = { limit: 100, background: 20, backgroundFloor: 0, orderFloor: 0, perAccount: 100, waitMs: 8_000 };
    const venue = new Probe({
      appEnv: 'test',
      fetch,
      clock: () => new Date(),
      shareReads: true,
      budget,
      lane: () => 'person',
      warn: () => {},
    });
    for (let i = 0; i < 49; i += 1) await venue.read({ type: 'clearinghouseState', user: `0xf${i}` });
    await vi.advanceTimersByTimeAsync(55_000);
    sent.length = 0;
    // Room for three: one of four halves would be left over.
    const reads = ['0xa', '0xb'].flatMap((user) =>
      ['clearinghouseState', 'spotClearinghouseState'].map((type) => venue.read({ type, user })),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(7_000);
    await Promise.all(reads);
    for (const user of ['0xa', '0xb']) expect(new Set(sent.filter((one) => one.endsWith(user))).size).toBe(1);
    expect(sent).toHaveLength(4);
  });
});

describe('a read whose caller left while it waited for room', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: a read whose page gave up still taking the room the next person waits for (#17297), and one person's leaving
  // stopping a read or the market listing that somebody else shares; the caller sees the same timeout, so only what is sent shows it.
  it('is not sent, unless somebody else waits for the same one', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T00:00:00.000Z') });
    let caller: AbortSignal | null = null;
    const sent: string[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { type, user } = JSON.parse(init.body) as { type: string; user?: string };
      sent.push(user === undefined ? type : `${type} ${user}`);
      const listing = type === 'meta' ? { universe: [] } : { tokens: [], universe: [] };
      return { ok: true, status: 200, text: async () => JSON.stringify(type === 'allMids' ? {} : user === undefined ? listing : []) };
    };
    const venue = new Probe({
      appEnv: 'test',
      fetch,
      shareReads: true,
      lane: () => 'person',
      caller: () => caller,
      budget: { limit: 100, background: 20, backgroundFloor: 0, orderFloor: 0, perAccount: 100, waitMs: 8_000 },
    });
    const fill = async () => {
      for (let i = 0; i < 5; i += 1) await venue.read({ type: 'frontendOpenOrders', user: `0xf${i}` });
      sent.length = 0;
      await vi.advanceTimersByTimeAsync(55_000);
    };
    const readBy = (from: AbortController | null, user: string) => {
      caller = from?.signal ?? null;
      return venue.read({ type: 'frontendOpenOrders', user }).then(
        () => 'answered',
        (error: Error) => error.message,
      );
    };

    await fill();
    const [first, second] = [new AbortController(), new AbortController()];
    const reads = [readBy(first, '0xa'), readBy(second, '0xb'), readBy(new AbortController(), '0xb'), readBy(null, '0xc')];
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sent).toEqual([]);
    first.abort();
    second.abort();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sent).toEqual(['frontendOpenOrders 0xb', 'frontendOpenOrders 0xc']);
    expect(await Promise.all(reads)).toEqual([expect.stringContaining('nobody waits for it'), 'answered', 'answered', 'answered']);

    await vi.advanceTimersByTimeAsync(60_000);
    await fill();
    const asked = new AbortController();
    caller = asked.signal;
    const left = venue.mids().catch(() => 'left');
    caller = null;
    const stays = venue.mids();
    await vi.advanceTimersByTimeAsync(1_000);
    asked.abort();
    await vi.advanceTimersByTimeAsync(7_000);
    expect((await stays).value.size).toBe(0);
    await left;
  });
});

describe('the market listing while the venue does not answer', () => {
  // Catches: every caller asking for the listing again right after it failed, which spends the room that orders, positions and fills are read with (#17160); types see a refusal either way, and the budget's tests only count what they are given.
  it.each(['order', 'exit'] as const)(
    'many callers cost a few reads a minute, an order still asks for itself, and the listing is back soon: %s',
    async (sends) => {
      let now = Date.parse('2026-12-24T01:26:00.000Z');
      let up = true;
      let lane: VenueLane = 'person';
      let listingReads = 0;
      const fetch: FetchLike = async (_url, init) => {
        const { type } = JSON.parse(init.body) as { type: string };
        if (type === 'meta' || type === 'spotMeta') listingReads += 1;
        const answer = type === 'meta' ? { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] } : { tokens: [], universe: [] };
        return {
          ok: up,
          status: up ? 200 : 502,
          text: async () => (up ? JSON.stringify(type === 'allMids' ? { BTC: '1' } : answer) : 'Bad gateway'),
        };
      };
      const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(now), shareReads: true, lane: () => lane, warn: () => {} });
      const minuteOfCallers = async () => {
        listingReads = 0;
        const said = new Set<string>();
        for (let i = 0; i < 60; i += 1, now += 1_000)
          await venue.mids().then(
            () => said.add('answered'),
            (error: Error) => said.add(error.message),
          );
        return { listingReads, said: [...said] };
      };
      const listingDown = { listingReads: 8, said: [expect.stringContaining('info meta answered HTTP 502')] };

      up = false;
      expect(await minuteOfCallers()).toEqual(listingDown);
      await expect(venue.mids()).rejects.toThrow('HTTP 502');
      listingReads = 0;
      lane = sends;
      up = true;
      expect((await venue.mids()).value.size).toBe(1);
      expect(listingReads).toBe(2);

      lane = 'person';
      up = false;
      now += 5 * 60_000;
      expect(await minuteOfCallers()).toEqual({ listingReads: 8, said: [expect.stringContaining('info allMids answered HTTP 502')] });
      expect(await minuteOfCallers()).toEqual(listingDown);
      up = true;
      now += 15_000;
      expect((await venue.mids()).value.size).toBe(1);
    },
  );
});

describe('the market listing while our own minute is full', () => {
  // Catches: every close waiting for seconds each time the listing is five minutes old, behind a read that waits in a page's place.
  it('serves a close from what was last read, for ten minutes more, and is read as soon as there is room', async () => {
    let now = Date.parse('2026-12-24T01:26:00.000Z');
    let lane: VenueLane = 'person';
    let listingReads = 0;
    const fetch: FetchLike = async (_url, init) => {
      const { type } = JSON.parse(init.body) as { type: string };
      if (type === 'meta') listingReads += 1;
      const answers: Record<string, Json> = {
        meta: { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
        spotMeta: { tokens: [], universe: [] },
        allMids: { BTC: '1' },
      };
      return { ok: true, status: 200, text: async () => JSON.stringify(answers[type] ?? []) };
    };
    const budget = { limit: 200, background: 40, backgroundFloor: 0, orderFloor: 0, exitFloor: 10, perAccount: 160, waitMs: 0 };
    const venue = new Probe({
      appEnv: 'test',
      fetch,
      clock: () => new Date(now),
      shareReads: true,
      lane: () => lane,
      warn: () => {},
      budget,
    });
    const fullMinutes = async (minutes: number) => {
      for (let i = 0; i < minutes * 30; i += 1) {
        now += 2_000;
        lane = 'order';
        for (let n = 0; n < 99; n += 1)
          await venue.read({ type: n < 9 ? 'userFees' : 'orderStatus', user: `0x${i}${n}` }).catch(() => null);
        lane = 'person';
        await venue.mids().catch(() => null);
      }
      lane = 'exit';
    };
    await venue.mids();
    await fullMinutes(8);
    // A close has room for itself, and none for the listing.
    expect((await venue.mids()).value.size).toBe(1);
    expect(listingReads).toBe(1);
    now += 61_000;
    await venue.mids();
    await vi.waitFor(() => expect(listingReads).toBe(2));
  });
});

describe('the withdrawals an account signed', () => {
  const OWNER = `0x${'a1'.repeat(20)}`;
  const STRANGER = `0x${'b2'.repeat(20)}`;
  const VENUE_CUTS_AT = 2_000;
  const START = Date.parse('2026-12-24T05:00:00.000Z');
  const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
  const deposit = (time: number) => ({ time, hash: hash(time), delta: { type: 'deposit', usdc: '1.0' } });
  const paid = (nonce: number) => ({
    time: nonce + 280_000,
    hash: hash(nonce),
    delta: { type: 'withdraw', usdc: '9.0', nonce: nonce * 1000, fee: '1.0' },
  });

  /** `takes`: how long the venue takes for an answer. */
  function account(ledgers: Record<string, { time: number }[]>, takes = 0) {
    let now = START;
    const starts: number[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { user, startTime } = JSON.parse(init.body) as { user: string; startTime: number };
      starts.push(startTime);
      const listed = (ledgers[user] ?? []).filter((e) => e.time >= startTime).sort((x, y) => x.time - y.time);
      now += takes;
      return { ok: true, status: 200, text: async () => JSON.stringify(listed.slice(0, VENUE_CUTS_AT)) };
    };
    const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(now), shareReads: true });
    const statuses = (nonces: number[], owner = OWNER) =>
      Promise.all(
        nonces.map(async (n) => {
          const { value } = await venue.withdrawal({ venueId: venue.venue.id, owner, subAccount: null }, String(n));
          return value === null ? null : `${value.status} ${value.txHash}`;
        }),
      );
    return { venue, starts, statuses, tick: (ms: number) => (now += ms) };
  }

  // Catches: every withdrawal somebody ever signed costing a read of its own at each look (#17292); each answer is right either way, so only the count shows it.
  it('are read in one go with the deposits, and one the venue has listed is not asked for again', async () => {
    const old = Array.from({ length: 10 }, (_, i) => START - (i + 1) * 86_400_000);
    const open = START - 60_000;
    const ledger = old.map(paid);
    const s = account({ [OWNER]: ledger });
    const done = old.map((n) => `done ${hash(n)}`);
    expect(await s.statuses([...old, open])).toEqual([...done, null]);
    await s.venue.deposits({ venueId: s.venue.venue.id, owner: OWNER, subAccount: null });
    expect(s.starts).toEqual([0]);

    s.tick(READ_FRESH_MS.history);
    expect(await s.statuses(old)).toEqual(done);
    expect(s.starts).toEqual([0]);

    ledger.push(paid(open));
    expect(await s.statuses([open])).toEqual([`done ${hash(open)}`]);
    expect(s.starts).toEqual([0, 0]);
    expect(await s.statuses([open], STRANGER)).toEqual([null]);
  });

  // Catches: a paid withdrawal that stays pending for good, because the venue leaves the newest entries out of a long list.
  it('one that a long list was cut before is still found, and one not paid yet is never shown as arrived', async () => {
    const [arrived, open] = [START - 600_000, START - 60_000];
    const busy = Array.from({ length: VENUE_CUTS_AT + 5 }, (_, i) => deposit(START - 90 * 86_400_000 + i));
    const s = account({ [OWNER]: [...busy, paid(arrived)] });
    expect(await s.statuses([arrived, open])).toEqual([`done ${hash(arrived)}`, null]);
    s.tick(READ_FRESH_MS.history);
    s.starts.length = 0;
    expect(await s.statuses([arrived])).toEqual([`done ${hash(arrived)}`]);
    expect(s.starts).toEqual([]);
  });

  // Catches: the newest deposits, arrivals and moves out missing without a word once the venue cuts a long list (#17298), and an entry lost or told twice where two pages meet.
  it('stand in a list read to its end, with the deposits, arrivals and other moves out, each entry once', async () => {
    const day = START - 90 * 86_400_000;
    // The cut falls between two equal entries of one millisecond: both are real, and each is told once.
    const busy = Array.from({ length: 2 * VENUE_CUTS_AT }, (_, i) => deposit(day + Math.max(i, VENUE_CUTS_AT)));
    busy.splice(0, VENUE_CUTS_AT - 1, ...Array.from({ length: VENUE_CUTS_AT - 1 }, (_, i) => deposit(day + i)));
    const sent = (time: number, user: string, destination: string) => ({
      time,
      hash: hash(time),
      delta: { type: 'internalTransfer', usdc: '5.0', fee: '0.0', user, destination },
    });
    const own = {
      time: START - 1_000,
      hash: hash(9),
      delta: { type: 'subAccountTransfer', usdc: '7.0', user: OWNER, destination: STRANGER },
    };
    const newest = [deposit(START - 4_000), sent(START - 3_000, STRANGER, OWNER), sent(START - 2_000, OWNER, STRANGER), own];
    const ledger = [...busy, ...newest];
    const s = account({ [OWNER]: ledger });
    const who = { venueId: s.venue.venue.id, owner: OWNER, subAccount: null };

    const deposits = (await s.venue.deposits(who)).value;
    expect(deposits[0]?.seenAt).toEqual(new Date(START - 4_000));
    expect(deposits).toHaveLength(busy.length + 1);
    expect(new Set(deposits.map((d) => d.depositRef)).size).toBe(busy.length + 1);
    expect((await s.venue.arrivals(who)).value.at(-1)).toMatchObject({ kind: 'transfer_in', arrivedAt: new Date(START - 3_000) });
    expect((await s.venue.departures(who)).value.map((d) => d.leftAt)).toEqual([new Date(START - 2_000)]);
    expect((await s.venue.ownMoves(who)).value.map((m) => m.movedAt)).toEqual([new Date(START - 1_000)]);
    expect(s.starts).toHaveLength(3);

    // What was read stays, so a list longer than one account's share of the venue's room still gets to its end.
    s.tick(READ_FRESH_MS.history);
    ledger.push(deposit(START - 500));
    const later = (await s.venue.deposits(who)).value;
    expect(later[0]?.seenAt).toEqual(new Date(START - 500));
    expect(new Set(later.map((d) => d.depositRef)).size).toBe(busy.length + 2);
    expect(s.starts).toHaveLength(4);
  });

  // Catches: a list from before a reward came, handed out as if it were of now: whoever counts back through it takes the reward for owned all along.
  it('say when they were asked for, also when the answer was kept', async () => {
    const s = account({ [OWNER]: [deposit(START - 4_000)] }, 3_000);
    const who = { venueId: s.venue.venue.id, owner: OWNER, subAccount: null };
    const read = async () =>
      (await Promise.all([s.venue.ownMoves(who), s.venue.departures(who), s.venue.arrivals(who), s.venue.deposits(who)])).map(({ asOf }) =>
        asOf.getTime(),
      );
    // what happened while it was on its way may be missing from it
    expect(await read()).toEqual([START, START, START, START]);
    s.tick(READ_FRESH_MS.heavy - 1);
    expect(await read()).toEqual([START, START, START, START]);
    s.tick(1);
    const again = START + 3_000 + READ_FRESH_MS.heavy;
    expect(await read()).toEqual([again, again, again, again]);
    expect(s.starts).toEqual([0, 0]);
  });

  // Catches: a list that can't be read to its end shown as if it were whole, or asked for again and again.
  it('are refused, not shown short, where one millisecond holds more than the venue lists', async () => {
    const s = account({ [OWNER]: Array.from({ length: VENUE_CUTS_AT + 1 }, () => deposit(START - 1_000)) });
    await expect(s.venue.deposits({ venueId: s.venue.venue.id, owner: OWNER, subAccount: null })).rejects.toThrow('cannot page past them');
    expect(s.starts).toEqual([0, START - 1_000]);
  });
});

// Catches: one person's fills read three times a minute because the journal, today's loss and the notices each count from another day; and a shorter
// list that lacks the newest fill, holds one from before its beginning, or is older than one that was read by itself.
describe('the lists of one account that begin at different times', () => {
  const HOUR = 3_600_000;
  const WHO = `0x${'a'.repeat(40)}`;
  const row = (type: string, time: number) => {
    const fill = { time, tid: time };
    return type === 'userTwapSliceFillsByTime' ? { fill, twapId: 1 } : fill;
  };
  function account(type: string) {
    let now = NOW;
    const times: number[] = [NOW - 50 * HOUR, NOW - 5 * HOUR, NOW - HOUR, NOW - 1_000];
    const starts: number[] = [];
    const fetch: FetchLike = async (_url, init) => {
      const { startTime } = JSON.parse(init.body) as { startTime: number };
      starts.push(startTime);
      const listed = times.filter((time) => time >= startTime).slice(0, 2_000);
      return { ok: true, status: 200, text: async () => JSON.stringify(listed.map((time) => row(type, time))) };
    };
    const venue = new Probe({ appEnv: 'test', fetch, clock: () => new Date(now), shareReads: true });
    const since = async (startTime: number, user = WHO) => {
      const list = (await venue.read({ type, user, startTime })) as { time?: number; fill?: { time: number } }[];
      return list.map((one) => one.time ?? one.fill?.time);
    };
    return { times, starts, since, venue, tick: (ms: number) => (now += ms) };
  }

  it.each(['userFillsByTime', 'userTwapSliceFillsByTime', 'userFunding'])('are cut from the longest one: %s', async (type) => {
    const s = account(type);
    const [long, day, hour] = [NOW - 90 * 24 * HOUR, NOW - 5 * HOUR, NOW - HOUR];
    const ask = async () => [await s.since(hour), await s.since(day), await s.since(long)];
    const said = () => [s.times.filter((t) => t >= hour), s.times.filter((t) => t >= day), s.times];
    expect(await ask()).toEqual(said());
    expect(s.starts).toEqual([hour, day, long]);

    s.tick(60_000);
    s.times.push(NOW + 30_000);
    s.starts.length = 0;
    expect(await ask()).toEqual(said());
    // Of the longest, only what was added: five minutes more than that, because clocks differ.
    const end = 5 * 60_000;
    expect(s.starts).toEqual([NOW - end]);

    // Their own order makes the next look a new one, and nobody else's list is cut from theirs.
    s.venue.forget([WHO], type === 'userFunding' ? undefined : 'order');
    s.times.push(NOW + 59_000);
    expect(await s.since(hour)).toEqual(s.times.filter((t) => t >= hour));
    await s.since(hour, `0x${'b'.repeat(40)}`);
    expect(s.starts).toEqual([NOW - end, NOW + 60_000 - end, hour]);
  });

  it('are each read by themselves where the longest is a long one, or was asked for long ago', async () => {
    const s = account('userFillsByTime');
    const [long, hour] = [NOW - 90 * 24 * HOUR, NOW - HOUR];
    await s.since(long);
    s.tick(10 * 60_000);
    await s.since(hour);
    expect(s.starts).toEqual([long, hour]);

    const busy = account('userFillsByTime');
    busy.times.unshift(...Array.from({ length: 3_000 }, (_, i) => NOW - 60 * 24 * HOUR + i));
    await busy.since(long);
    busy.starts.length = 0;
    expect(await busy.since(hour)).toEqual([NOW - HOUR, NOW - 1_000]);
    expect(busy.starts).toEqual([hour]);

    // The next longest then answers for the shorter ones.
    await busy.since(NOW - 5 * HOUR);
    busy.tick(60_000);
    busy.starts.length = 0;
    expect(await busy.since(hour)).toEqual([NOW - HOUR, NOW - 1_000]);
    expect(busy.starts).toEqual([NOW - 5 * 60_000]);
  });

  // Catches: the newest fills missing from a short list because the long one grew past what the venue lists in one answer.
  it('are never cut from a list that grew too long since', async () => {
    const s = account('userFillsByTime');
    const [long, hour] = [NOW - 90 * 24 * HOUR, NOW - HOUR];
    await s.since(long);
    s.times.push(...Array.from({ length: 1_999 }, (_, i) => NOW + i));
    s.tick(60_000);
    expect(await s.since(hour)).toEqual(s.times.filter((time) => time >= hour).slice(0, 2_000));
  });

  // Catches: 20 to 120 points for a long past each time something was traded, and a list that lacks a row or holds one twice.
  it('only grow at their end: what was read once is not asked for again, and the list is the exchange’s to the row', async () => {
    const s = account('userFillsByTime');
    const long = NOW - 90 * 24 * HOUR;
    s.times.unshift(...Array.from({ length: 1_990 }, (_, i) => NOW - 60 * 24 * HOUR + i));
    await s.since(long);
    for (const added of [3, 0, 40]) {
      const now = s.tick(120_000);
      // Some stand under the same millisecond, and one comes to us a minute after it happened.
      s.times.push(...Array.from({ length: added }, (_, i) => now - 60_000 + Math.floor(i / 2)));
      s.venue.forget([WHO], 'order');
      expect(await s.since(long)).toEqual(s.times.slice(0, 2_000));
    }
    // Now it is a whole page, which never changes any more. What comes after it stands on the next one.
    s.starts.length = 0;
    s.tick(3_600_000);
    s.times.push(s.tick(0));
    s.venue.forget([WHO], 'order');
    expect(await s.since(long)).toEqual(s.times.slice(0, 2_000));
    expect(s.starts).toEqual([]);
  });

  // Catches: the newest rows missing where more was added than the exchange answers at once.
  it('are read whole again where their end is as long as a page', async () => {
    const s = account('userFunding');
    const hour = NOW - HOUR;
    await s.since(hour);
    const now = s.tick(60_000);
    s.times.push(...Array.from({ length: 600 }, (_, i) => now - 1_000 + i));
    s.starts.length = 0;
    await s.since(hour);
    expect(s.starts).toEqual([now - 60_000 - 5 * 60_000, hour]);
  });
});
