import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAmount, ZERO } from '@intafaced/ledger-client/money';
import { AddressReader, type RealAccount, type RealFill, type RealRecord } from '@intafaced/address-reader';
import { MarketReader, MarketReaderError, type MarketReaderEvents } from '@intafaced/market-reader';
import type { ReplayAddressResult } from '@intafaced/venue-contracts';
import type { ListedCoin } from '../market.js';
import { a, money, order, person, send, world } from '../practice.testkit.js';
import { buildScenarioFromAddress, type ReplayAddressReads } from './from-address.js';
import { ReplayManager } from './manager.js';
import { BTC_ETH_COINS, buildRecordedScenarios } from './scenarios.js';

const NOW_MS = Date.parse('2026-12-24T20:00:00.000Z');
const START_MS = Date.parse('2026-12-24T18:15:00.000Z');
const EVENTS: MarketReaderEvents = { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} };

const COINS: readonly ListedCoin[] = [
  ...BTC_ETH_COINS,
  ...['SOL', 'XRP', 'DOGE', 'AVAX', 'LINK', 'SUI'].map((coin) => ({
    coin,
    dex: null,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    marginTiers: [{ from: '0', maxLeverage: 20 }],
  })),
];

function addressOf(n: number): string {
  return `0x${String(n).padStart(40, '0')}`;
}

function sampleCandles() {
  const [selloff] = buildRecordedScenarios();
  const lead = selloff?.leadCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
  const ten = selloff?.revealedCandles.find((c) => c.symbol === 'BTC-PERP')?.candles ?? [];
  return [...lead, ...ten].map((c) => ({
    openMs: c.openMs,
    open: formatAmount(c.openPrice),
    high: formatAmount(c.highPrice),
    low: formatAmount(c.lowPrice),
    close: formatAmount(c.closePrice),
    volume: formatAmount(c.baseVolume),
  }));
}

function sampleFills(coins: readonly string[]): RealFill[] {
  return coins.flatMap((coin, i) => [
    {
      id: `open-${coin}-${i}`,
      orderId: `ord-open-${i}`,
      coin,
      side: 'buy' as const,
      price: a('49260'),
      size: a('1.5'),
      before: ZERO,
      made: null,
      taker: true,
      fee: a('33.25'),
      feeCoin: 'USDC',
      liquidates: false,
      atMs: START_MS - 5 * 60_000,
    },
    {
      id: `close-${coin}-${i}`,
      orderId: `ord-close-${i}`,
      coin,
      side: 'sell' as const,
      price: a('48720'),
      size: a('1.5'),
      before: a('1.5'),
      made: a('-810'),
      taker: true,
      fee: a('32.88'),
      feeCoin: 'USDC',
      liquidates: true,
      atMs: START_MS + 8 * 60_000,
    },
  ]);
}

const SAMPLE_RECORD: RealRecord = {
  now: { worth: a('50000'), futures: a('-810') },
  points: [{ atMs: START_MS - 60_000, worth: a('60000'), made: ZERO }],
  futures: [],
};

const EMPTY_ACCOUNT: RealAccount = {
  money: 'together',
  lists: [{ list: '', token: 0, worth: a('50000'), positions: [] }],
  coins: [{ token: 0, name: 'USDC', total: a('50000') }],
  orders: [],
  ordersCut: false,
  sliced: [],
  leverage: new Map(),
  atMs: NOW_MS,
  steady: true,
};

afterEach(() => {
  vi.useRealTimers();
});

describe('replay lookup budget, concurrency, cancellation and cache (project-state#5642)', () => {
  // Catches: ten visitors looking up large public accounts flooding Hyperliquid's shared queue and delaying live prices, charts, or orders.
  it('prices, books, charts and live orders do not wait while ten people look up large accounts', async () => {
    vi.useFakeTimers({ now: NOW_MS });
    const bars = sampleCandles();
    const wireBars = bars.map((b) => ({
      t: b.openMs,
      T: b.openMs + 59_999,
      o: b.open,
      h: b.high,
      l: b.low,
      c: b.close,
      v: b.volume,
    }));

    const reader = new MarketReader({
      events: EVENTS,
      clock: Date.now,
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body) as { type: string; req?: { coin: string }; coin?: string };
        if (body.type === 'l2Book') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () =>
              JSON.stringify({
                coin: body.coin ?? 'BTC',
                time: Date.now(),
                levels: [[{ px: '49000', sz: '5', n: 1 }], [{ px: '49001', sz: '5', n: 1 }]],
              }),
          };
        }
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(wireBars) };
      },
    });

    const addressReader = new AddressReader({
      allowance: reader,
      clock: Date.now,
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body) as { type: string };
        if (body.type === 'userFills') {
          const fills = sampleFills(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'AVAX']).map((f, idx) => ({
            coin: f.coin,
            px: formatAmount(f.price),
            sz: formatAmount(f.size),
            side: f.side === 'buy' ? 'B' : 'A',
            time: f.atMs,
            startPosition: formatAmount(f.before),
            dir: f.made === null ? 'Open Long' : 'Close Long',
            closedPnl: f.made === null ? '0' : formatAmount(f.made),
            hash: `0x${String(idx).padStart(64, '0')}`,
            oid: idx + 1,
            crossed: true,
            fee: formatAmount(f.fee),
            tid: idx + 1,
            feeToken: 'USDC',
          }));
          return { ok: true, status: 200, text: async () => JSON.stringify(fills) };
        }
        if (body.type === 'userTwapSliceFills') return { ok: true, status: 200, text: async () => '[]' };
        if (body.type === 'userFunding') return { ok: true, status: 200, text: async () => '[]' };
        if (body.type === 'userNonFundingLedgerUpdates') return { ok: true, status: 200, text: async () => '[]' };
        if (body.type === 'userAbstraction') return { ok: true, status: 200, text: async () => JSON.stringify('unifiedAccount') };
        if (body.type === 'spotClearinghouseState') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ balances: [{ coin: 'USDC', token: 0, total: '50000', hold: '0' }] }),
          };
        }
        if (body.type === 'userFees') return { ok: true, status: 200, text: async () => JSON.stringify({ dailyUserVlm: [] }) };
        if (body.type === 'portfolio') {
          const span = {
            accountValueHistory: [[START_MS - 60_000, '60000']],
            pnlHistory: [[START_MS - 60_000, '0']],
          };
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify([
                ['day', span],
                ['week', span],
                ['month', span],
                ['allTime', span],
                ['perpDay', span],
                ['perpWeek', span],
                ['perpMonth', span],
                ['perpAllTime', span],
              ]),
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ role: 'user' }) };
      },
    });

    const reads: ReplayAddressReads = {
      account: async (_addr, opts) => {
        if (opts?.signal?.aborted) throw new Error('aborted');
        return EMPTY_ACCOUNT;
      },
      fills: (addr, turn, opts) => addressReader.fills(addr, turn, opts),
      funding: (addr, span, turn) => addressReader.funding(addr, span, turn),
      marginMoves: (addr, sinceMs, opts) => addressReader.marginMoves(addr, sinceMs, opts),
      record: (addr, turn, opts) => addressReader.record(addr, turn, opts),
      role: (addr, turn, opts) => addressReader.role(addr, turn, opts),
      volume: (addr, turn, opts) => addressReader.volume(addr, turn, opts),
    };

    const manager = new ReplayManager({
      now: Date.now,
      listedCoins: () => COINS,
      reads,
      history: reader,
      bookOf: () => null,
    });

    const w = world({ start: '10000' });
    const trader = person('live-trader');
    w.live('BTC', { bid: '49000', ask: '49001', mark: '49000' });

    try {
      // Launch 10 concurrent people looking up 10 distinct large accounts (6 markets each).
      const lookups: Promise<ReplayAddressResult>[] = [];
      for (let i = 1; i <= 10; i += 1) {
        lookups.push(manager.fromAddress(`visitor:${i}`, { address: addressOf(i) }));
      }
      // At most 2 lookups execute concurrently; the other 8 wait in line.
      expect(manager.stats().running).toBe(2);
      expect(manager.stats().waiting).toBe(8);

      await vi.advanceTimersByTimeAsync(50);

      // While the 10 large lookups are running/queued, live prices, wide book, live chart, and live order all succeed immediately with 0 wait!
      const liveWideBook = await reader.wideBook({ coin: 'BTC', figures: 3 });
      expect(liveWideBook.bids[0]?.px).toBe('49000');

      const liveChart = await reader.candles({
        coin: 'LINK',
        interval: '1m',
        startMs: START_MS,
        endMs: START_MS + 600_000,
        turn: 'person',
      });
      expect(liveChart.length).toBeGreaterThan(0);

      const orderBefore = await money(w, trader);
      await send(w, trader, order('buy', { amount: '0.05', price: '49100' }));
      expect(await money(w, trader)).not.toBe(orderBefore);

      const report = reader.line();
      expect(report.person.waitedMs).toBe(0);
      expect(report.first.waitedMs).toBe(0);
      expect(report.replay.weight).toBeLessThanOrEqual(720);

      // Cancel all 10 pending lookups cleanly.
      for (let i = 1; i <= 10; i += 1) manager.cancel(`visitor:${i}`);
      const results = await Promise.all(lookups);
      await vi.advanceTimersByTimeAsync(10);
      expect(results.length).toBe(10);
      expect(manager.stats().running).toBe(0);
      expect(manager.stats().waiting).toBe(0);
    } finally {
      reader.close();
      addressReader.close();
      w.close();
    }
  });

  // Catches: duplicate reads of the same 10 minutes, one person starting multiple lookups at once, or a cancelled lookup continuing to run.
  it('enforces one lookup per person, cancels cleanly, coalesces concurrent identical reads, and caches completed windows', async () => {
    const bars = sampleCandles();
    const fills = sampleFills(['BTC']);
    let nowMs = NOW_MS;
    let activeReads = 0;
    let maxConcurrent = 0;
    let fillsCalls = 0;
    const gates: { resolve: () => void; signal?: AbortSignal }[] = [];
    let wakeGate: (() => void) | null = null;
    const waitForGates = async (count: number) => {
      while (gates.length < count) {
        await new Promise<void>((resolve) => {
          wakeGate = resolve;
        });
      }
    };

    const reads: ReplayAddressReads = {
      fills: vi.fn(async (_addr, _turn, opts) => {
        fillsCalls += 1;
        activeReads += 1;
        maxConcurrent = Math.max(maxConcurrent, activeReads);
        try {
          await new Promise<void>((resolve, reject) => {
            if (opts?.signal?.aborted) {
              reject(new Error('aborted'));
              return;
            }
            const onAbort = () => reject(new Error('aborted'));
            opts?.signal?.addEventListener('abort', onAbort, { once: true });
            gates.push({
              resolve: () => {
                opts?.signal?.removeEventListener('abort', onAbort);
                resolve();
              },
              signal: opts?.signal,
            });
            const wake = wakeGate;
            wakeGate = null;
            wake?.();
          });
          return { fromMs: null, lines: fills };
        } finally {
          activeReads -= 1;
        }
      }),
      account: vi.fn(async () => EMPTY_ACCOUNT),
      funding: vi.fn(async () => []),
      marginMoves: vi.fn(async () => []),
      record: vi.fn(async () => SAMPLE_RECORD),
      role: vi.fn(async () => ({ is: 'account' as const })),
      volume: vi.fn(async () => new Map()),
    };

    const history = {
      candles: vi.fn(async () => bars),
      candlesSoFar: vi.fn(async () => ({ rows: bars, wholeToMs: NOW_MS })),
      wideBook: vi.fn(async () => {
        throw new Error('unused');
      }),
      fundingHistory: vi.fn(async () => []),
    };

    const manager = new ReplayManager({
      now: () => nowMs,
      listedCoins: () => COINS,
      reads,
      history,
      bookOf: (id) => (id === 'book-1' ? addressOf(1) : null),
    });

    // Two different visitors ask for the SAME address concurrently -> coalesced into ONE upstream lookup!
    const a1 = manager.fromAddress('visitor:a', { address: addressOf(1) });
    const b1 = manager.fromAddress('visitor:b', { address: addressOf(1) });
    // Visitor C starts a lookup for address 2, then immediately switches to address 3 -> address 2 is cancelled!
    const c2 = manager.fromAddress('visitor:c', { address: addressOf(2) });
    const c3 = manager.fromAddress('visitor:c', { address: addressOf(3) });
    // Visitor D asks for address 4 while 2 lookups (addr 1 & addr 3) are already running -> queued!
    const d4 = manager.fromAddress('visitor:d', { address: addressOf(4) });

    expect(await c2).toMatchObject({ ok: false, failure: 'no_answer' });
    await waitForGates(2);
    expect(maxConcurrent).toBeLessThanOrEqual(2);
    expect(manager.stats().running).toBe(2);
    expect(manager.stats().waiting).toBe(1);

    // Explicit cancel removes queued visitor D immediately without ever calling Hyperliquid for address 4.
    expect(manager.cancel('visitor:d')).toBe(true);
    expect(await d4).toMatchObject({ ok: false, failure: 'no_answer' });
    expect(manager.stats().waiting).toBe(0);

    // Release active gates for address 1 and address 3.
    while (gates.length > 0) gates.shift()?.resolve();
    const [resA1, resB1, resC3] = await Promise.all([a1, b1, c3]);
    expect(resA1.ok).toBe(true);
    expect(resB1.ok).toBe(true);
    expect(resC3.ok).toBe(true);
    // Caller A and Caller B got distinct caller-scoped IDs and cannot read each other's scenarios.
    if (resA1.ok && resB1.ok) {
      expect(resA1.scenario.id).not.toBe(resB1.scenario.id);
      expect(manager.get('visitor:b', resA1.scenario.id)).toBeNull();
      expect(manager.get('visitor:a', resA1.scenario.id)?.id).toBe(resA1.scenario.id);
    }

    const callsBeforeCacheHit = fillsCalls;
    // Reading address 1 again (by visitor E OR via borrowed book pointing to address 1) makes ZERO upstream calls!
    const e1 = await manager.fromAddress('visitor:e', { address: addressOf(1) });
    const borrowed = await manager.fromAddress('visitor:f', { book: 'book-1' });
    expect(e1.ok).toBe(true);
    expect(borrowed.ok).toBe(true);
    expect(fillsCalls).toBe(callsBeforeCacheHit);
    // Borrowed lookup served from cache MUST NEVER leak the underlying address!
    if (borrowed.ok) {
      expect(borrowed.scenario.source).toBe('borrowed');
      expect(borrowed.scenario.address).toBeNull();
      expect(borrowed.scenario.title).toContain('Public trader');
      // Nor may what it really did in those minutes: the public list of trades names both sides, so one exact trade would tell whose account it is.
      const decide = { decisionA: null, decisionB: null };
      const lent = await manager.run('visitor:f', { scenarioId: borrowed.scenario.id, ...decide });
      expect(lent?.actualEvents).toEqual([]);
      const pasted = e1.ok ? await manager.run('visitor:e', { scenarioId: e1.scenario.id, ...decide }) : null;
      expect(pasted?.actualEvents.length).toBeGreaterThan(0);
    }

    // After 16 minutes it is read again, behind the one who asks: they get the one found before while Hyperliquid hasn't answered yet.
    nowMs += 16 * 60_000;
    expect((await manager.fromAddress('visitor:e', { address: addressOf(1) })).ok).toBe(true);
    await waitForGates(1);
    expect(manager.lookup('visitor:e', { kind: 'start', from: { address: addressOf(1) } })?.state).toBe('done');
    expect(manager.stats().running).toBe(1);
    while (gates.length > 0) gates.shift()?.resolve();
    await vi.waitFor(() => expect(manager.stats().running).toBe(0));
    expect(fillsCalls).toBe(callsBeforeCacheHit + 1);
    // What was read behind them counts from then on, so nothing is read for whoever asks next.
    expect((await manager.fromAddress('visitor:e', { address: addressOf(1) })).ok).toBe(true);
    expect(manager.stats().running).toBe(0);

    // One that is hours old is not shown any more: whoever asks waits for a fresh one.
    nowMs += 3 * 60 * 60_000;
    let answered = false;
    const e1Fresh = manager.fromAddress('visitor:e', { address: addressOf(1) }).finally(() => {
      answered = true;
    });
    await waitForGates(1);
    expect(answered).toBe(false);
    while (gates.length > 0) gates.shift()?.resolve();
    expect((await e1Fresh).ok).toBe(true);
    expect(fillsCalls).toBe(callsBeforeCacheHit + 2);

    // Non-blocking lookup() returns immediately with live progress, supports poll and cancel, and serves cache hits synchronously.
    const cachedStart = manager.lookup('visitor:g', { kind: 'start', from: { address: addressOf(1) } });
    expect(cachedStart?.state).toBe('done');
    expect(cachedStart?.outcome?.ok).toBe(true);

    const asyncStart = manager.lookup('visitor:h', { kind: 'start', from: { address: addressOf(9) } });
    expect(asyncStart?.state).toBe('reading');
    expect(asyncStart?.phase).toBeTruthy();
    const polled = manager.lookup('visitor:h', { kind: 'poll' });
    expect(polled?.id).toBe(asyncStart?.id);
    expect(polled?.state).toBe('reading');
    const cancelled = manager.lookup('visitor:h', { kind: 'cancel' });
    expect(cancelled?.state).toBe('cancelled');
    for (let i = 0; i < 12 && manager.stats().running > 0; i += 1) await Promise.resolve();
    expect(manager.stats().running).toBe(0);
  });

  // Catches: ten minutes that nobody asked for read as if somebody waited, and somebody who then asks for them left waiting behind everybody.
  it('what nobody waits for is looked up ahead, and is read as theirs once somebody comes for it', async () => {
    const [bars, turns] = [sampleCandles(), Array<string>()];
    const goes: (() => void)[] = [];
    const reads: ReplayAddressReads = {
      fills: vi.fn(async (_address, turn, opts) => {
        turns.push(turn ?? 'none');
        await new Promise<void>((resolve, reject) => {
          goes.push(resolve);
          opts?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
        return { fromMs: null, lines: sampleFills(['BTC']) };
      }),
      account: vi.fn(async () => EMPTY_ACCOUNT),
      funding: vi.fn(async () => []),
      marginMoves: vi.fn(async () => []),
      record: vi.fn(async () => SAMPLE_RECORD),
      role: vi.fn(async () => ({ is: 'account' as const })),
      volume: vi.fn(async () => new Map()),
    };
    const history = {
      candles: vi.fn(async () => bars),
      candlesSoFar: vi.fn(async () => ({ rows: bars, wholeToMs: NOW_MS })),
      wideBook: () => Promise.reject(new Error('unused')),
      fundingHistory: async () => [],
    };
    const manager = new ReplayManager({ now: () => NOW_MS, listedCoins: () => COINS, reads, history, bookOf: () => null, nobody: 'lent' });
    const lent = manager.fromAddress('lent', { address: addressOf(1) });
    await vi.waitFor(() => expect(turns).toEqual(['ahead']));
    const visitor = manager.fromAddress('visitor:a', { address: addressOf(1) });
    await vi.waitFor(() => expect(turns).toEqual(['ahead', 'replay']));
    for (const go of goes) go();
    // Both have it, by one reading.
    expect([(await lent).ok, (await visitor).ok]).toEqual([true, true]);
    expect(turns).toHaveLength(2);
    expect(manager.stats()).toMatchObject({ running: 0, waiting: 0, cached: 1 });
  });

  // Catches: older drops double-fetching 2,000 fills via fillsByTime+fills, internal aborts falsely saying "Lookup was cancelled.", or 10-position whales scanning unbounded candidate bursts.
  it('avoids double-fetching fills, separates internal aborts from cancels, and bounds multi-market candle bursts', async () => {
    const bars = sampleCandles();
    const tenNames = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'AVAX', 'LINK', 'SUI', 'AAVE', 'ARB'];
    const tenCoins: ListedCoin[] = tenNames.map((coin) => ({
      coin,
      dex: null,
      szDecimals: 2,
      maxLeverage: 20,
      onlyIsolated: false,
      marginTiers: [{ from: '0', maxLeverage: 20 }],
    }));
    const nowMs = START_MS + 32 * 3_600_000;
    const drop2Start = START_MS + 10 * 3_600_000;
    const drop2Bars = bars.map((b) => ({ ...b, openMs: b.openMs + 10 * 3_600_000 }));
    const record: RealRecord = {
      now: { worth: a('190100'), futures: a('-9900') },
      points: [
        { atMs: START_MS - 60_000, worth: a('200000'), made: ZERO },
        { atMs: START_MS + 15 * 60_000, worth: a('195000'), made: a('-5000') },
        { atMs: drop2Start - 60_000, worth: a('195000'), made: a('-5000') },
        { atMs: drop2Start + 15 * 60_000, worth: a('190100'), made: a('-9900') },
      ],
      futures: [
        { atMs: START_MS - 60_000, made: ZERO },
        { atMs: START_MS + 15 * 60_000, made: a('-5000') },
        { atMs: drop2Start - 60_000, made: a('-5000') },
        { atMs: drop2Start + 15 * 60_000, made: a('-9900') },
      ],
    };
    const openPositions = tenNames.map((coin) => ({
      coin,
      size: a('1.5'),
      value: a('73080'),
      profit: a('-810'),
      margin: ZERO,
      isolated: false,
      leverage: 10,
    }));
    const fillsByTime = vi.fn(async () => ({ fromMs: START_MS, lines: [], truncated: true }));
    const fills = vi.fn(async () => ({ fromMs: null, lines: [] }));
    const candles = vi.fn(async ({ startMs }: { readonly startMs: number }) => (startMs >= drop2Start - 2 * 3_600_000 ? drop2Bars : bars));
    const reads: ReplayAddressReads = {
      account: vi.fn(async () => EMPTY_ACCOUNT),
      money: vi.fn(async () => 'by list' as const),
      spot: vi.fn(async () => []),
      positions: vi.fn(async () => [{ list: '', token: 0, worth: a('190100'), positions: openPositions }]),
      fills,
      fillsByTime,
      funding: vi.fn(async () => []),
      marginMoves: vi.fn(async () => []),
      record: vi.fn(async () => record),
      role: vi.fn(async () => ({ is: 'account' as const })),
      volume: vi.fn(async () => new Map()),
    };

    const res = await buildScenarioFromAddress({
      rawAddress: addressOf(42),
      shown: true,
      id: 'whale-bounded',
      nowMs,
      listedCoins: tenCoins,
      reads,
      history: {
        candles,
        candlesSoFar: vi.fn(async () => ({ rows: bars, wholeToMs: nowMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });
    expect(res.ok).toBe(true);
    // Older (>12h) drop skipped fillsByTime and called reads.fills once (no double 2,000-fill fetch).
    expect(fillsByTime).not.toHaveBeenCalled();
    expect(fills).toHaveBeenCalledTimes(1);
    // Only the first 10-position candidate's 10 coins were fetched (second 10-coin burst bounded & disclosed).
    expect(candles).toHaveBeenCalledTimes(10);
    if (res.ok) {
      expect(res.scenario.gaps.join(' ')).toContain('Stopped scanning smaller multi-market candidate drops');
      expect(res.scenario.partialSearch).toBe(true);
    }

    // Internal MarketReaderError('aborted') without user signal.aborted must NOT falsely say "Lookup was cancelled.".
    const controller = new AbortController();
    const internalAbort = await buildScenarioFromAddress({
      rawAddress: addressOf(43),
      shown: true,
      id: 'internal-abort',
      nowMs,
      listedCoins: tenCoins,
      reads,
      signal: controller.signal,
      history: {
        candles: vi.fn(async () => {
          throw new MarketReaderError('aborted', 'internal abort');
        }),
        candlesSoFar: vi.fn(async () => ({ rows: [], wholeToMs: nowMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });
    expect(internalAbort.ok).toBe(false);
    if (!internalAbort.ok) {
      expect(internalAbort.cancelled).toBeUndefined();
      expect(internalAbort.words).not.toContain('cancelled');
    }

    // When an earlier drop is truncated AND recent verified windows exceed 24 open markets, report both reasons plainly.
    const twentyFiveCoins: ListedCoin[] = Array.from({ length: 25 }, (_, i) => ({
      coin: `C${i}`,
      dex: null,
      szDecimals: 2,
      maxLeverage: 10,
      onlyIsolated: false,
      marginTiers: [{ from: '0', maxLeverage: 10 }],
    }));
    const manyOpen = twentyFiveCoins.map((c) => ({
      coin: c.coin,
      size: a('1'),
      value: a('100'),
      profit: ZERO,
      margin: ZERO,
      isolated: false,
      leverage: 10,
    }));
    const manyRes = await buildScenarioFromAddress({
      rawAddress: addressOf(44),
      shown: true,
      id: 'too-many-markets',
      nowMs,
      listedCoins: twentyFiveCoins,
      reads: {
        ...reads,
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('200000'), positions: manyOpen }]),
        fills: vi.fn(async () => ({ fromMs: drop2Start - 60_000, lines: [] })),
      },
      history: {
        candles: vi.fn(async () => []),
        candlesSoFar: vi.fn(async () => ({ rows: [], wholeToMs: nowMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });
    expect(manyRes.ok).toBe(false);
    if (!manyRes.ok) {
      expect(manyRes.words).toContain('traded 25 markets at once. We can replay up to 24');
    }
  });

  // Catches: 1–2 coin retail accounts missing a steeper drop between coarse portfolio ticks, OR 3-coin small accounts scanning unbounded candidate slices without marking partialSearch.
  it('scans 1–2 coin accounts exhaustively in one call and marks partialSearch on budget-capped wider accounts', async () => {
    const bars = sampleCandles();
    const hour = 3_600_000;
    const nowMs = START_MS + 65 * hour;
    const dropAt = (offsetHours: number) => START_MS + offsetHours * hour;
    const shifted = (offsetHours: number) => bars.map((b) => ({ ...b, openMs: b.openMs + offsetHours * hour }));
    const drops = [
      { offset: 0, drop: '-3500' },
      { offset: 12, drop: '-3000' },
      { offset: 24, drop: '-2500' },
      { offset: 36, drop: '-2000' },
      { offset: 48, drop: '-1800' },
    ];
    let runningPnl = 0;
    const points: { atMs: number; worth: ReturnType<typeof a>; made: ReturnType<typeof a> }[] = [];
    const futures: { atMs: number; made: ReturnType<typeof a> }[] = [];
    for (const d of drops) {
      const t = dropAt(d.offset);
      points.push({ atMs: t - 60_000, worth: a('8000'), made: a(String(runningPnl)) });
      futures.push({ atMs: t - 60_000, made: a(String(runningPnl)) });
      runningPnl += Number(d.drop);
      points.push({ atMs: t + 15 * 60_000, worth: a('8000'), made: a(String(runningPnl)) });
      futures.push({ atMs: t + 15 * 60_000, made: a(String(runningPnl)) });
    }
    const smallRecord: RealRecord = {
      now: { worth: a('8000'), futures: a(String(runningPnl)) },
      points,
      futures,
    };
    const btcOpen = {
      coin: 'BTC',
      size: a('0.1'),
      value: a('4900'),
      profit: a('-50'),
      margin: ZERO,
      isolated: false,
      leverage: 10,
    };
    // Hidden steeper dip at +30h (strictly between the +24h and +36h portfolio drop intervals, simulating a rebounded coarse perpWeek tick).
    // Contiguous 1m bars across the full 65h active span verify zero skipped windows and partialSearch === undefined.
    const hiddenWorstStart = dropAt(30);
    const spanOrigin = START_MS - 60 * 60_000;
    const totalBars = Math.floor((nowMs - spanOrigin) / 60_000);
    const barByMs = new Map<number, { openMs: number; open: string; high: string; low: string; close: string; volume: string }>();
    for (let i = 0; i < totalBars; i += 1) {
      const openMs = spanOrigin + i * 60_000;
      barByMs.set(openMs, { openMs, open: '49200', high: '49205', low: '49195', close: '49200', volume: '10' });
    }
    for (const b of [...shifted(0), ...shifted(48)]) barByMs.set(b.openMs, b);
    for (let step = 0; step < 10; step += 1) {
      const openMs = hiddenWorstStart + step * 60_000;
      const o = 49_200 - step * 150;
      const c = 49_200 - (step + 1) * 150;
      barByMs.set(openMs, { openMs, open: String(o), high: String(o + 5), low: String(c - 5), close: String(c), volume: '10' });
    }
    const fullBtcBars = [...barByMs.values()].sort((a, b) => a.openMs - b.openMs);

    const fillsByTime = vi.fn(async (_addr: string, opts: { readonly fromMs: number }) => ({
      fromMs: opts.fromMs,
      lines: [],
      truncated: false,
    }));
    const fills = vi.fn(async () => ({ fromMs: null, lines: [] }));
    const candles = vi.fn(async () => fullBtcBars);

    // 1. Single-coin account: 1 fillsByTime + 1 exhaustive full-span candle call recovers the hidden +30h crash with partialSearch absent.
    const single = await buildScenarioFromAddress({
      rawAddress: addressOf(99),
      shown: true,
      id: 'small-single-exhaustive',
      nowMs,
      listedCoins: BTC_ETH_COINS,
      reads: {
        account: vi.fn(async () => EMPTY_ACCOUNT),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('8000'), positions: [btcOpen] }]),
        fills,
        fillsByTime,
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => []),
        record: vi.fn(async () => smallRecord),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: {
        candles,
        candlesSoFar: vi.fn(async () => ({ rows: fullBtcBars, wholeToMs: nowMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });
    expect(single.ok).toBe(true);
    expect(fillsByTime).toHaveBeenCalledTimes(1);
    expect(fills).not.toHaveBeenCalled();
    expect(candles).toHaveBeenCalledTimes(1);
    if (single.ok) {
      expect(single.scenario.startMs).toBe(hiddenWorstStart);
      expect(single.scenario.partialSearch).toBeUndefined();
    }

    // 2. Single-coin exhaustive scan falls back cleanly to a verified runner-up window when the steepest drop fails equity/margin check.
    const fallbackNow = dropAt(14);
    const fallbackFills: RealFill[] = [
      {
        id: 'fb-open-1',
        orderId: 'fbo1',
        coin: 'BTC',
        side: 'buy',
        price: a('49200'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('10'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: dropAt(0) - 5 * 60_000,
      },
      {
        id: 'fb-close-1',
        orderId: 'fbc1',
        coin: 'BTC',
        side: 'sell',
        price: a('47700'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-2250'),
        taker: true,
        fee: a('10'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: dropAt(0) + 12 * 60_000,
      },
      {
        id: 'fb-open-2',
        orderId: 'fbo2',
        coin: 'BTC',
        side: 'buy',
        price: a('49260'),
        size: a('1.5'),
        before: ZERO,
        made: null,
        taker: true,
        fee: a('33.25'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: dropAt(12) - 5 * 60_000,
      },
      {
        id: 'fb-close-2',
        orderId: 'fbc2',
        coin: 'BTC',
        side: 'sell',
        price: a('48720'),
        size: a('1.5'),
        before: a('1.5'),
        made: a('-810'),
        taker: true,
        fee: a('32.88'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: dropAt(12) + 8 * 60_000,
      },
    ];
    const fbBars = new Map<number, { openMs: number; open: string; high: string; low: string; close: string; volume: string }>();
    const fbOrigin = dropAt(0) - 65 * 60_000;
    const fbCount = Math.floor((fallbackNow - fbOrigin) / 60_000);
    for (let i = 0; i < fbCount; i += 1) {
      const openMs = fbOrigin + i * 60_000;
      fbBars.set(openMs, { openMs, open: '49200', high: '49205', low: '49195', close: '49200', volume: '10' });
    }
    // Steepest drop at +0h (-$2,250) where preceding equity ($2,000) is below 20x margin ($3,690), followed by verifiable drop at +12h (-$810) after deposit ($50,000).
    for (let step = 0; step < 10; step += 1) {
      const openMs = dropAt(0) + step * 60_000;
      const o = 49_200 - step * 150;
      const c = 49_200 - (step + 1) * 150;
      fbBars.set(openMs, { openMs, open: String(o), high: String(o + 5), low: String(c - 5), close: String(c), volume: '10' });
    }
    for (const b of shifted(12)) fbBars.set(b.openMs, b);
    const fbCandleRows = [...fbBars.values()].sort((a, b) => a.openMs - b.openMs);
    const fbRecord: RealRecord = {
      now: { worth: a('49190'), futures: a('-3060') },
      points: [
        { atMs: dropAt(0) - 10 * 60_000, worth: a('2000'), made: ZERO },
        { atMs: dropAt(12) - 10 * 60_000, worth: a('50000'), made: a('-2250') },
      ],
      futures: [
        { atMs: dropAt(0) - 10 * 60_000, made: ZERO },
        { atMs: dropAt(0) + 15 * 60_000, made: a('-2250') },
        { atMs: dropAt(12) - 10 * 60_000, made: a('-2250') },
        { atMs: dropAt(12) + 15 * 60_000, made: a('-3060') },
      ],
    };
    const fbRes = await buildScenarioFromAddress({
      rawAddress: addressOf(98),
      shown: true,
      id: 'small-single-fallback',
      nowMs: fallbackNow,
      listedCoins: BTC_ETH_COINS,
      reads: {
        account: vi.fn(async () => EMPTY_ACCOUNT),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('49190'), positions: [] }]),
        fills,
        fillsByTime: vi.fn(async (_addr, { fromMs }) => ({
          fromMs,
          lines: fallbackFills.filter((f) => f.atMs >= fromMs),
          truncated: false,
        })),
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => [
          { id: 'dep-6h', atMs: dropAt(6), kind: 'deposit', perpDelta: a('50000'), unifiedDelta: a('50000') },
        ]),
        record: vi.fn(async () => fbRecord),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: {
        candles: vi.fn(async () => fbCandleRows),
        candlesSoFar: vi.fn(async () => ({ rows: fbCandleRows, wholeToMs: fallbackNow })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });
    expect(fbRes.ok).toBe(true);
    if (fbRes.ok) {
      expect(fbRes.scenario.startMs).toBe(dropAt(12));
      expect(fbRes.scenario.partialSearch).toBe(true);
      expect(fbRes.scenario.gaps.join(' ')).toContain('did not cover reconstructed margin');
    }

    // 3. Small account with 3 active coins across candidate slices hits the 3-slice budget and honestly flags partialSearch: true.
    const threeOpen = ['BTC', 'ETH', 'SOL'].map((coin) => ({ ...btcOpen, coin }));
    const candlesThree = vi.fn(async ({ startMs }: { readonly startMs: number }) => {
      const bestMatch = drops.reduce((closest, d) =>
        Math.abs(dropAt(d.offset) - startMs) < Math.abs(dropAt(closest.offset) - startMs) ? d : closest,
      );
      return shifted(bestMatch.offset);
    });
    const three = await buildScenarioFromAddress({
      rawAddress: addressOf(100),
      shown: true,
      id: 'small-three-partial',
      nowMs,
      listedCoins: COINS,
      reads: {
        account: vi.fn(async () => EMPTY_ACCOUNT),
        money: vi.fn(async () => 'by list' as const),
        spot: vi.fn(async () => []),
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('8000'), positions: threeOpen }]),
        fills,
        fillsByTime,
        funding: vi.fn(async () => []),
        marginMoves: vi.fn(async () => []),
        record: vi.fn(async () => smallRecord),
        role: vi.fn(async () => ({ is: 'account' as const })),
        volume: vi.fn(async () => new Map()),
      },
      history: {
        candles: candlesThree,
        candlesSoFar: vi.fn(async () => ({ rows: bars, wholeToMs: nowMs })),
        wideBook: vi.fn(async () => {
          throw new Error('unused');
        }),
        fundingHistory: vi.fn(async () => []),
      },
    });
    expect(three.ok).toBe(true);
    expect(candlesThree).toHaveBeenCalledTimes(3);
    if (three.ok) {
      expect(three.scenario.gaps.join(' ')).toContain('Stopped scanning smaller candidate drops after checking 3');
      expect(three.scenario.partialSearch).toBe(true);
    }
  });
});
