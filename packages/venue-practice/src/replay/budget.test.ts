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
  coins: [],
  orders: [],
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
                levels: [
                  [{ px: '49000', sz: '5', n: 1 }],
                  [{ px: '49001', sz: '5', n: 1 }],
                ],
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

      const liveChart = await reader.candles({ coin: 'LINK', interval: '1m', startMs: START_MS, endMs: START_MS + 600_000, turn: 'person' });
      expect(liveChart.length).toBeGreaterThan(0);

      const orderBefore = await money(w, trader);
      await send(w, trader, order('buy', { amount: '0.05', price: '49100' }));
      expect(await money(w, trader)).not.toBe(orderBefore);

      const report = reader.line();
      expect(report.person.waitedMs).toBe(0);
      expect(report.first.waitedMs).toBe(0);
      expect(report.replay.weight).toBeLessThanOrEqual(480);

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
    }

    // After cache TTL expires (16 minutes), a fresh lookup reads again.
    nowMs += 16 * 60_000;
    const e1Fresh = manager.fromAddress('visitor:e', { address: addressOf(1) });
    await waitForGates(1);
    while (gates.length > 0) gates.shift()?.resolve();
    expect((await e1Fresh).ok).toBe(true);
    expect(fillsCalls).toBe(callsBeforeCacheHit + 1);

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
      positions: vi.fn(async () => [{ list: '', token: 0, worth: a('50000'), positions: openPositions }]),
      fills,
      fillsByTime,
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
      expect(manyRes.words).toContain('more than 2,000 trades');
      expect(manyRes.words).toContain('25 open markets together (limit 24)');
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
    const hiddenWorstStart = dropAt(30);
    const hiddenWorstBars = Array.from({ length: 70 }, (_, i) => {
      const openMs = hiddenWorstStart - 60 * 60_000 + i * 60_000;
      const step = Math.max(0, i - 60);
      const o = 49_200 - step * 150;
      const c = i < 60 ? 49_200 : 49_200 - (step + 1) * 150;
      return { openMs, open: String(o), high: String(o + 5), low: String(c - 5), close: String(c), volume: '10' };
    });
    const fullBtcBars = [...shifted(0), ...hiddenWorstBars, ...shifted(48)];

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
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('8000'), positions: [btcOpen] }]),
        fills,
        fillsByTime,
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

    // 2. Small account with 3 active coins across candidate slices hits the 3-slice budget and honestly flags partialSearch: true.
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
        positions: vi.fn(async () => [{ list: '', token: 0, worth: a('8000'), positions: threeOpen }]),
        fills,
        fillsByTime,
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
