import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOX_HISTORY_KEEP_MS, BOX_WEIGHT_BUDGET, type VenueLane } from './budget.js';
import { FILLS_GRID_MS, type FetchLike, type Json } from './core.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

/**
 * THE BOX UNDER A WAVE OF TESTERS, MEASURED: the live venue server's kit (shared reads, the weight budget, its
 * keeps), driven minute by minute by the reads the beta's box made, against a venue that weighs each request as
 * Hyperliquid's rate-limit docs do and answers 429 past 1,200 a minute.
 *
 * The readers and their rates are the beta's own (`trade.venue_reads_minute` and `hl.venue_weight_minute`, 5 Dec 2026,
 * 00:38–00:45 UTC with one tester trading and 01:55–01:57 UTC idle): the balance watch and the margin-use watch each read
 * 24 accounts a minute, Profit lock asks fills 60 times a minute, the builder-fee poster and recon 3 and 2; a trading
 * desk's preview and order read the account's fee rates, leverage, builder approval and agents and its state, then
 * read its order back; its door polls the builder approval and agents every 2 s; its closed-trades journal reads the
 * account's fills, positions, orders and funding each time it is polled.
 *
 * "Before" is the box as it ran (no budget, the journal polled every 2 s with every trade's candles and funding asked
 * from each moment, a desk's leverage through the door, the account mode kept 5 minutes). "After" is this change.
 */
class Box extends HyperliquidTestnetUserVenue {
  read(body: Record<string, Json>) {
    return this.info(body);
  }
  acted(user: string) {
    this.forgetReads([user], 'order');
  }
}

const LIGHT = new Set(['clearinghouseState', 'spotClearinghouseState', 'orderStatus', 'l2Book', 'allMids']);
/** Hyperliquid's documented weight, as its server counts it: what the box really spent, whatever the kit thinks. */
const venueWeight = (type: string) => (LIGHT.has(type) ? 2 : 20);

interface Run {
  /** The steady minutes' weight at the venue, and the persons' part of it. */
  readonly minutes: number[];
  readonly person: number[];
  /** Person reads refused in each minute from the start, warm-up included. */
  readonly refusedByMinute: number[];
  readonly answered429: number;
  readonly personRefused: number;
  readonly backgroundRefused: number;
}

interface Wave {
  /** Desks open on the perpetuals desk, each with its own wallet, the trading ones first. */
  readonly openDesks: number;
  readonly trading: number;
  /** Of the trading desks, how many also show their closed trades. */
  readonly journals: number;
  /** Every linked account the background watches read in turn. */
  readonly accounts: number;
}

const before = { budget: false, journalEveryMs: 2_000, journalCandles: 15, leverageOnBox: true, modeKeptMs: 300_000, groupedSince: false };
const after = { budget: true, journalEveryMs: 15_000, journalCandles: 0, leverageOnBox: false, modeKeptMs: undefined, groupedSince: true };
type Box_ = typeof before | typeof after;

/** Testers arrive and every keep fills in the first two minutes; what is measured is the steady box after. */
const WARM_UP_MS = 120_000;

async function run(wave: Wave, box: Box_, minutes = 10): Promise<Run> {
  const lanes = new AsyncLocalStorage<VenueLane>();
  const spentAt: Array<{ atMs: number; weight: number }> = [];
  let answered429 = 0;
  const startAll = Date.now();
  /** What reached the venue each minute from the run's start, by lane, weighed as the venue weighs it. */
  const sentBy: Array<{ person: number; background: number }> = [];
  /** Person reads refused each minute from the run's start. */
  const refusedBy: number[] = [];
  const fetch: FetchLike = async (_url, init) => {
    const type = String((JSON.parse(init.body) as { type: string }).type);
    const nowMs = Date.now();
    const minute = Math.floor((nowMs - startAll) / 60_000);
    const row = (sentBy[minute] ??= { person: 0, background: 0 });
    row[lanes.getStore() ?? 'background'] += venueWeight(type);
    while (spentAt.length > 0 && spentAt[0]!.atMs <= nowMs - 60_000) spentAt.shift();
    spentAt.push({ atMs: nowMs, weight: venueWeight(type) });
    if (spentAt.reduce((a, s) => a + s.weight, 0) > 1_200) {
      answered429 += 1;
      return { ok: false, status: 429, text: async () => 'null' };
    }
    return { ok: true, status: 200, text: async () => '[]' };
  };
  const venue = new Box({
    appEnv: 'test',
    fetch,
    shareReads: true,
    timeoutMs: 5_000,
    lane: () => lanes.getStore() ?? 'background',
    ...(box.budget ? { budget: BOX_WEIGHT_BUDGET, keepMs: BOX_HISTORY_KEEP_MS } : {}),
    ...(box.modeKeptMs ? { keepMs: { userAbstraction: box.modeKeptMs } } : {}),
  });
  let personRefused = 0;
  let backgroundRefused = 0;
  const warmUpEndsMs = Date.now() + WARM_UP_MS;
  const as = (lane: VenueLane, body: Record<string, Json>) =>
    lanes.run(lane, () =>
      venue.read(body).catch(() => {
        if (lane === 'person')
          refusedBy[Math.floor((Date.now() - startAll) / 60_000)] = (refusedBy[Math.floor((Date.now() - startAll) / 60_000)] ?? 0) + 1;
        if (Date.now() < warmUpEndsMs) return;
        if (lane === 'person') personRefused += 1;
        else backgroundRefused += 1;
      }),
    );
  const wallet = (i: number) => `0x${i.toString(16).padStart(40, '0')}`;
  const every = (ms: number, tick: (n: number) => void, afterMs = 0) => {
    let n = 0;
    let t: ReturnType<typeof setInterval> | null = null;
    const first = setTimeout(() => {
      tick(n++);
      t = setInterval(() => tick(n++), ms);
    }, afterMs);
    return () => {
      clearTimeout(first);
      if (t) clearInterval(t);
    };
  };
  const startMs = Date.now();
  const hourOf = (ms: number) => Math.floor(ms / FILLS_GRID_MS) * FILLS_GRID_MS;
  const stops = [
    // The balance watch and the margin-use watch: 24 accounts a minute each, in turn.
    every(2_500, (n) => {
      const user = wallet(n % wave.accounts);
      void as('background', { type: 'clearinghouseState', user });
      void as('background', { type: 'spotClearinghouseState', user });
    }),
    every(2_500, (n) => {
      const user = wallet((n + 7) % wave.accounts);
      void as('background', { type: 'clearinghouseState', user });
      void as('background', { type: 'userAbstraction', user });
    }),
    // Profit lock, the builder-fee poster and recon: fills of a few accounts, from the hour.
    every(
      1_000,
      (n) => void as('background', { type: 'userFillsByTime', user: wallet(n % 4), startTime: hourOf(Date.now()), aggregateByTime: false }),
    ),
    every(
      12_000,
      (n) =>
        void as('background', { type: 'userFillsByTime', user: wallet(10 + (n % 30)), startTime: hourOf(startMs), aggregateByTime: false }),
    ),
    // The door's market reads nobody waits on: spot days and funding.
    every(20_000, () => void as('background', { type: 'spotMetaAndAssetCtxs' })),
    every(30_000, () => void as('background', { type: 'predictedFundings' })),
  ];
  for (let d = 0; d < wave.openDesks; d += 1) {
    const user = wallet(1_000 + d);
    // Testers open their desks over the first 90 s, as people arrive, not in one millisecond.
    const arrives = Math.floor((d * 90_000) / Math.max(1, wave.openDesks));
    // Every open desk's door polls: our builder approval and the session's agents, every 2 s.
    stops.push(
      every(
        2_000,
        () => {
          void as('person', { type: 'maxBuilderFee', user, builder: wallet(9) });
          void as('person', { type: 'extraAgents', user });
          if (box.leverageOnBox) void as('person', { type: 'activeAssetData', user, coin: 'ETH' });
        },
        arrives,
      ),
    );
    if (d < wave.trading) {
      // A trade a minute: the preview and the order read the account, then it is read back.
      stops.push(
        every(
          60_000,
          () => {
            void (async () => {
              await Promise.all(
                ['userFees', 'activeAssetData', 'maxBuilderFee', 'extraAgents', 'clearinghouseState'].map((type) =>
                  as('person', { type, user, ...(type === 'activeAssetData' ? { coin: 'ETH' } : {}) }),
                ),
              );
              venue.acted(user);
              for (let i = 0; i < 3; i += 1) await as('person', { type: 'orderStatus', user, oid: i });
            })();
          },
          arrives,
        ),
      );
    }
    if (d < wave.journals) {
      stops.push(
        every(
          box.journalEveryMs,
          () => {
            const since = Date.now() - 13 * 86_400_000;
            const start = box.groupedSince ? hourOf(since) : since;
            void as('person', { type: 'userFillsByTime', user, startTime: hourOf(since), aggregateByTime: false });
            void as('person', { type: 'clearinghouseState', user });
            void as('person', { type: 'historicalOrders', user });
            void as('person', { type: 'userFunding', user, startTime: start });
            for (let c = 0; c < box.journalCandles; c += 1) {
              const end = Math.floor(Date.now() / 60_000) * 60_000 + 59_999;
              void as('person', {
                type: 'candleSnapshot',
                req: { coin: 'ETH', interval: '1m', startTime: since + c * 3_600_000, endTime: end },
              });
            }
          },
          arrives,
        ),
      );
    }
  }
  await vi.advanceTimersByTimeAsync(minutes * 60_000 + 1_000);
  for (const stop of stops) stop();
  await vi.advanceTimersByTimeAsync(10_000);
  // The first minutes are warm-up (testers arriving, every keep empty); the minutes after are the steady box.
  const steady = sentBy.slice(WARM_UP_MS / 60_000, minutes);
  return {
    minutes: steady.map((m) => m.person + m.background),
    person: steady.map((m) => m.person),
    refusedByMinute: Array.from({ length: minutes }, (_, i) => refusedBy[i] ?? 0),
    answered429,
    personRefused,
    backgroundRefused,
  };
}

const worst = (r: Run) => Math.max(...r.minutes);
const mean = (xs: readonly number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);

describe('the box under a wave of testers', { timeout: 180_000 }, () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-05T00:00:30.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('measured: one tester trading with their journal open, alone on the box', async () => {
    const wave = { openDesks: 1, trading: 1, journals: 1, accounts: 60 };
    const was = await run(wave, before);
    const now = await run(wave, after);
    const idleNow = await run({ ...wave, openDesks: 0, trading: 0, journals: 0 }, after);
    report('1 tester trading + journal', was, now, idleNow);
    expect(worst(was)).toBeGreaterThan(1_200);
    expect(was.answered429).toBeGreaterThan(0);
    // One tester's whole session costs the box well under its budget: under a fifth of it, on top of the idle box.
    expect(worst(now) - worst(idleNow)).toBeLessThan(BOX_WEIGHT_BUDGET.limit / 5);
    expect(now.answered429).toBe(0);
    expect(now.personRefused).toBe(0);
  });

  it("measured: Phantom's wave, 50 open desks with 5 trading and their journals open, stays under the budget", async () => {
    const wave = { openDesks: 50, trading: 5, journals: 5, accounts: 120 };
    const was = await run(wave, before, 12);
    const now = await run(wave, after, 12);
    report('50 open, 5 trading + journal (all 50 arriving within 90 s)', was, now, null);
    expect(was.answered429).toBeGreaterThan(0);
    expect(worst(now)).toBeLessThanOrEqual(BOX_WEIGHT_BUDGET.limit);
    expect(now.answered429).toBe(0);
    // Each desk's first reads of its builder approval and agents (40 weight a desk) are 2,000 for 50 desks arriving in
    // 90 s: they wait their turn and some are refused and asked again, for the first minutes. After it, none is.
    expect(now.refusedByMinute.slice(6).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("a background job can never take the persons' room: with 1,000 accounts watched, desks still read", async () => {
    const wave = { openDesks: 10, trading: 5, journals: 5, accounts: 1_000 };
    const now = await run({ ...wave }, after);
    report('1,000 accounts watched, 10 open, 5 trading + journal', null, now, null);
    expect(worst(now)).toBeLessThanOrEqual(BOX_WEIGHT_BUDGET.limit);
    expect(now.answered429).toBe(0);
    expect(now.personRefused).toBe(0);
  });
});

function report(name: string, was: Run | null, now: Run, idle: Run | null) {
  const line = (r: Run) =>
    `worst minute ${worst(r)}, mean ${mean(r.minutes)} (persons' part: mean ${mean(r.person)}, worst ${Math.max(...r.person)}), 429s ${r.answered429}, person reads refused ${r.personRefused} (by minute from the start: ${r.refusedByMinute.join(' ')}), background reads deferred ${r.backgroundRefused}`;
  process.stdout.write(
    `\n[load] ${name}\n${was ? `  before: ${line(was)}\n` : ''}  after:  ${line(now)}\n${idle ? `  idle box after: ${line(idle)}\n` : ''}`,
  );
}
