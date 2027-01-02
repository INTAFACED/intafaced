import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketReader } from './reader.js';
import type { ReaderFetch, ReaderSocket } from './door.js';
import type { RealTrade } from './types.js';

interface Sent {
  readonly method: string;
  readonly subscription?: { readonly type: string; readonly coin?: string; readonly c?: string; readonly dex?: string };
}

class ControlledSocket implements ReaderSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: Sent[] = [];
  readonly active = new Set<string>();
  closed = false;

  send(data: string): void {
    const parsed = JSON.parse(data) as Sent;
    this.sent.push(parsed);
    if (parsed.method === 'ping') {
      queueMicrotask(() => this.say('pong', {}));
      return;
    }
    const sub = parsed.subscription;
    if (!sub) return;
    const about = sub.c ?? sub.coin ?? sub.dex;
    const key = about === undefined ? sub.type : `${sub.type}:${about}`;
    if (parsed.method === 'subscribe') this.active.add(key);
    else this.active.delete(key);
    queueMicrotask(() => this.say('subscriptionResponse', parsed));
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.();
  }

  say(channel: string, data: unknown): void {
    if (!this.closed) this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }

  subscribed(prefix?: string): string[] {
    return this.sent
      .filter((m) => m.subscription !== undefined)
      .map((m) => {
        const s = m.subscription!;
        const about = s.c ?? s.coin ?? s.dex;
        return `${m.method} ${about === undefined ? s.type : `${s.type}:${about}`}`;
      })
      .filter((s) => (prefix === undefined ? true : s.startsWith(prefix)));
  }
}

const ctxOf = (mark: string, dayBaseVlm: string, dayNtlVlm = '500000') => ({
  markPx: mark,
  oraclePx: mark,
  prevDayPx: '100.0',
  funding: '0.0000125',
  openInterest: '100.0',
  dayBaseVlm,
  dayNtlVlm,
});

const l2Book = (coin: string, time: number, px: string, sz = '10') => ({
  s: {
    coin,
    time,
    levels: [[{ px: String(Number(px) - 0.1), sz, n: 1 }], [{ px: String(Number(px) + 0.1), sz, n: 1 }]],
  },
});

const flush = async (n = 6) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

const START_MS = Date.UTC(2026, 11, 29, 4, 0, 0);

describe('silent post-confirmation trade stream stalls', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const boot = async (opts: {
    readonly coins: readonly string[];
    readonly initVol?: string;
    readonly candles?: (req: { coin: string; interval: string; startTime: number; endTime: number }) => unknown[];
    readonly followBooks?: readonly string[];
  }) => {
    const sockets: ControlledSocket[] = [];
    const warnings: string[] = [];
    const taped: string[] = [];
    const tradesHeard: { coin: string; trades: readonly RealTrade[] }[] = [];
    const initVol = opts.initVol ?? '50';
    let candleCalls = 0;

    const universe = opts.coins.map((name) => ({ name, szDecimals: 4, maxLeverage: 20, marginTableId: 20 }));
    const ctxs = opts.coins.map((_, i) => ctxOf('100', initVol, String(1_000_000 - i * 1_000)));
    let oneMinCandleCalls = 0;
    const fetch: ReaderFetch = async (_url, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      let answer: unknown = [];
      if (body.type === 'metaAndAssetCtxs') answer = [{ universe, marginTables: [] }, ctxs];
      else if (body.type === 'candleSnapshot') {
        candleCalls += 1;
        const req = body.req as { coin: string; interval: string; startTime: number; endTime: number };
        if (req.interval === '1m') oneMinCandleCalls += 1;
        answer = opts.candles ? opts.candles(req) : [{ t: START_MS, o: '100', h: '100', l: '100', c: '100', v: '1' }];
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
    };

    const reader = new MarketReader({
      dexs: [],
      clock: () => Date.now(),
      connect: () => {
        const s = new ControlledSocket();
        sockets.push(s);
        return s;
      },
      fetch,
      unpaced: true,
      tape: {
        onEach: (coin, trades) => taped.push(`${coin} ${trades.map((t) => t.id).join(' ')}`),
        onHears: (coin) => taped.push(`${coin} heard`),
        onLost: (coin, silently) => taped.push(`${coin} ${silently ? 'silent' : 'cut'}`),
      },
      warn: (m) => warnings.push(m),
      events: {
        onBook: () => {},
        onPrices: () => {},
        onTrades: (coin, trades) => tradesHeard.push({ coin, trades }),
        onAway: () => {},
      },
    });
    if (opts.followBooks !== undefined) reader.followBooks(opts.followBooks);
    reader.watch(opts.coins);
    await vi.advanceTimersByTimeAsync(0);
    await flush();
    const sock = sockets[0];
    if (!sock) throw new Error('expected socket to open');
    sock.open();
    await vi.advanceTimersByTimeAsync(0);
    await flush();
    return {
      reader,
      sock,
      sockets,
      warnings,
      taped,
      tradesHeard,
      candleCalls: () => candleCalls,
      oneMinCandleCalls: () => oneMinCandleCalls,
    };
  };

  // Catches: silent post-ack stall where real exchange volume & candles advance while trades:<coin> emits nothing.
  it('detects confirmed silent post-ack stall on rising dayBaseVolume, falls back to exchange candles, and recovers without inventing prices', async () => {
    const bars: { t: number; o: string; h: string; l: string; c: string; v: string }[] = [
      { t: START_MS, o: '100', h: '100', l: '100', c: '100', v: '2' },
    ];
    const { reader, sock, warnings } = await boot({
      coins: ['BTC'],
      initVol: '50',
      candles: () => bars,
    });
    sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100', '50')] });
    sock.say('l2', l2Book('BTC', Date.now(), '100'));
    await flush();

    // Load initial live 1m chart at t=0.
    const initial = await reader.candles({ coin: 'BTC', interval: '1m', startMs: START_MS, endMs: Date.now() });
    expect(initial).toHaveLength(1);
    expect(initial[0]?.close).toBe('100');

    // Warm up past post-ack window with normal activeAssetCtx at volume 50.
    for (let s = 1; s <= 5; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      sock.say('activeAssetCtx', { coin: 'BTC', ctx: ctxOf('100', '50') });
      sock.say('l2', l2Book('BTC', Date.now(), '100', String(10 + (s % 2))));
    }

    // Now exchange trades real volume (+8 BTC -> dayBaseVlm = 58) at $112 in the next minute, but trades:BTC is silently stalled!
    const nextMin = START_MS + 60_000;
    bars.push({ t: nextMin, o: '102', h: '112', l: '102', c: '112', v: '8' });
    const unsubsBefore = sock.subscribed('unsubscribe trades:BTC').length;

    for (let s = 6; s <= 65; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      const vol = s >= 26 ? '58' : '50';
      const px = s >= 26 ? '112' : '100';
      sock.say('activeAssetCtx', { coin: 'BTC', ctx: ctxOf(px, vol) });
      if (s % 20 === 0) sock.say('assetCtxs', { dex: '', ctxs: [ctxOf(px, vol)] });
      sock.say('l2', l2Book('BTC', Date.now(), px, String(10 + (s % 2))));
    }

    // Must have detected silent stall, resubscribed trades:BTC, and warned.
    expect(sock.subscribed('unsubscribe trades:BTC').length).toBeGreaterThan(unsubsBefore);
    expect(warnings.some((w) => w.includes('silent after confirmation with rising volume'))).toBe(true);

    // Reading the chart now fetches real exchange candles (never invented!) and shows the newly timestamped bar.
    const repaired = await reader.candles({ coin: 'BTC', interval: '1m', startMs: START_MS, endMs: Date.now() });
    expect(repaired.at(-1)).toEqual({ openMs: nextMin, open: '102', high: '112', low: '102', close: '112', volume: '8' });
    reader.close();
  });

  // Catches: false positive on a quiet market where mark/oracle move sharply with ZERO real trades on the exchange.
  it('never false-triggers or invents candles on a quiet market when marks move +12% with flat dayBaseVolume', async () => {
    const { reader, sock, warnings, oneMinCandleCalls } = await boot({
      coins: ['QUIET'],
      initVol: '50',
      followBooks: [],
      candles: () => [{ t: START_MS, o: '100', h: '100', l: '100', c: '100', v: '1' }],
    });
    sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100', '50')] });
    await flush();
    await reader.candles({ coin: 'QUIET', interval: '1m', startMs: START_MS, endMs: Date.now() });
    await vi.advanceTimersByTimeAsync(1_000);
    sock.say('activeAssetCtx', { coin: 'QUIET', ctx: ctxOf('100', '50') });
    await flush();
    const callsAfterInit = oneMinCandleCalls();
    const unsubsBefore = sock.subscribed('unsubscribe trades:QUIET').length;

    // 3 full minutes: mark moves $100 -> $112 while dayBaseVlm stays flat at '50'.
    for (let s = 2; s <= 180; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      const px = (100 + (12 * s) / 180).toFixed(2);
      sock.say('activeAssetCtx', { coin: 'QUIET', ctx: ctxOf(px, '50') });
      if (s % 20 === 0) sock.say('assetCtxs', { dex: '', ctxs: [ctxOf(px, '50')] });
    }

    expect(sock.subscribed('unsubscribe trades:QUIET').length).toBe(unsubsBefore);
    expect(warnings.filter((w) => w.includes('silent after confirmation'))).toHaveLength(0);
    // Chart stays at its real last traded bar ($100) — never invents synthetic $112 candle!
    const soFar = await reader.candlesSoFar({ coin: 'QUIET', interval: '1m', startMs: START_MS, endMs: Date.now() });
    expect(soFar.rows.at(-1)?.close).toBe('100');
    expect(oneMinCandleCalls()).toBe(callsAfterInit);
    reader.close();
  });

  // Catches: false alarm on a low-volume market when assetCtxs lags behind a real heard trade, or rolling-24h volume drops.
  it('handles a low-volume market with lagged assetCtxs updates and rolling-24h drops without false resubscribes', async () => {
    const { reader, sock, warnings } = await boot({
      coins: ['LOW'],
      initVol: '50',
      followBooks: [],
    });
    sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100', '50')] });
    await flush();

    // Advance 30s past warmup, then a tiny 0.01 trade arrives on trades:LOW while assetCtxs still reports 50 for 10s, then 50.01.
    for (let s = 1; s <= 120; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      if (s === 35) {
        sock.say('trades', [{ coin: 'LOW', side: 'B', px: '100.5', sz: '0.01', tid: 101, time: Date.now() }]);
      }
      if (s % 20 === 0) {
        // s=40 still stale (50), s=60 catches up (50.01), s=80/100/120 rolling 24h drops to 48.00
        const vol = s < 60 ? '50' : s < 80 ? '50.01' : '48';
        sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100.5', vol)] });
      }
    }
    expect(sock.subscribed('unsubscribe trades:LOW')).toHaveLength(0);
    expect(warnings.filter((w) => w.includes('silent after confirmation'))).toHaveLength(0);

    // Now a genuine silent stall adds +0.02 above the rolled-down baseline (48 -> 48.02) with 0 trades heard -> must detect!
    for (let s = 121; s <= 190; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      if (s % 20 === 0) sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100.6', '48.02')] });
    }
    expect(sock.subscribed('unsubscribe trades:LOW').length).toBeGreaterThanOrEqual(1);
    reader.close();
  });

  // Catches: unnecessary resubscribe when a delayed trade burst arrives inside the 30s grace window.
  it('cancels stall suspicion cleanly when a delayed trade burst arrives within the grace window', async () => {
    const { reader, sock, warnings } = await boot({
      coins: ['BURST'],
      initVol: '50',
      followBooks: [],
    });
    sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100', '50')] });
    await flush();
    await reader.candles({ coin: 'BURST', interval: '1m', startMs: START_MS, endMs: Date.now() });

    for (let s = 1; s <= 80; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      // At s=10 activeAssetCtx already reflects +5 BTC; delayed trade burst arrives 18s later at s=28 (< 30s grace).
      const vol = s >= 10 ? '55' : '50';
      sock.say('activeAssetCtx', { coin: 'BURST', ctx: ctxOf('101', vol) });
      if (s === 28) {
        sock.say('trades', [
          { coin: 'BURST', side: 'B', px: '101', sz: '2', tid: 201, time: Date.now() - 100 },
          { coin: 'BURST', side: 'A', px: '101', sz: '3', tid: 202, time: Date.now() },
        ]);
      }
      if (s % 20 === 0) sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('101', vol)] });
    }
    expect(sock.subscribed('unsubscribe trades:BURST')).toHaveLength(0);
    expect(warnings.filter((w) => w.includes('silent after confirmation'))).toHaveLength(0);
    const rows = await reader.candles({ coin: 'BURST', interval: '1m', startMs: START_MS, endMs: Date.now() });
    // Initial candle had v=1, delayed burst added 2+3=5 -> exact volume 6, zero double-count.
    expect(rows.at(-1)?.volume).toBe('6');
    reader.close();
  });

  // Catches: mass silent stall flooding the send budget or starving order-book subscriptions in queues.first.
  it('paces mass stall resubscribes per tick with backoff and never starves book subscriptions', async () => {
    const coins = Array.from({ length: 15 }, (_, i) => `M${i}`);
    const { reader, sock } = await boot({
      coins,
      initVol: '50',
      followBooks: ['M0'],
    });
    const sendCtxs = (vol: string) =>
      sock.say('assetCtxs', { dex: '', ctxs: coins.map((_, i) => ctxOf('100', vol, String(1_000_000 - i * 1_000))) });
    sendCtxs('50');
    sock.say('l2', l2Book('M0', Date.now(), '100'));
    await flush();

    // Advance past warmup, then all 15 coins simultaneously show rising volume with 0 trades.
    for (let s = 1; s <= 35; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      sock.say('l2', l2Book('M0', Date.now(), '100', String(10 + (s % 2))));
      if (s === 26) sendCtxs('60');
      else if (s % 20 === 0) sendCtxs('50');
    }
    // At s=56 (30s after s=26), first tick triggers at most 5 resubscribes (TRADE_STALLS_PER_TICK=5).
    for (let s = 36; s <= 55; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      sock.say('l2', l2Book('M0', Date.now(), '100', String(10 + (s % 2))));
      if (s % 20 === 0) sendCtxs('60');
    }
    const beforeMass = sock.subscribed('unsubscribe trades:').length;
    // Request a new book right as the mass stall tick fires.
    reader.followBooks(['M0', 'M14']);
    await vi.advanceTimersByTimeAsync(1_000);
    sock.say('l2', l2Book('M0', Date.now(), '100', '12'));
    const afterOneTick = sock.subscribed('unsubscribe trades:').length;
    expect(afterOneTick - beforeMass).toBeLessThanOrEqual(5);
    expect(sock.subscribed('subscribe l2:M14')).toHaveLength(1);
    reader.close();
  });

  // Catches: recovery double-counting candle volume or re-emitting historical snapshot trades as live fills.
  it('recovers without double-counting candle volume or re-emitting snapshot trades', async () => {
    const min0 = START_MS;
    const min1 = START_MS + 60_000;
    const exchangeBars: { t: number; o: string; h: string; l: string; c: string; v: string }[] = [
      { t: min0, o: '100', h: '100', l: '100', c: '100', v: '2' },
    ];
    const { reader, sock, tradesHeard, taped } = await boot({
      coins: ['BTC'],
      initVol: '50',
      candles: () => exchangeBars,
    });
    sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100', '50')] });
    sock.say('l2', l2Book('BTC', Date.now(), '100'));
    await flush();
    await reader.candles({ coin: 'BTC', interval: '1m', startMs: min0, endMs: Date.now() });

    // Hear 2 BTC live trade in min1.
    for (let s = 1; s <= 61; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      const vol = s >= 61 ? '52' : '50';
      sock.say('activeAssetCtx', { coin: 'BTC', ctx: ctxOf('100', vol) });
      if (s % 20 === 0) sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('100', vol)] });
      sock.say('l2', l2Book('BTC', Date.now(), '100', String(10 + (s % 2))));
      if (s === 61) {
        // Real live trade of 2 BTC in min1
        sock.say('trades', [{ coin: 'BTC', side: 'B', px: '101', sz: '2', tid: 1, time: min1 + 500 }]);
      }
    }
    expect(tradesHeard.flatMap((e) => e.trades).map((t) => t.id)).toEqual(['1']);

    // Now trades:BTC silently stalls; exchange executes 3 more BTC in min1 (total min1 bar v=5, dayBaseVlm=55).
    exchangeBars.push({ t: min1, o: '101', h: '105', l: '101', c: '105', v: '5' });
    const unsubsBefore = sock.subscribed('unsubscribe trades:BTC').length;
    for (let s = 62; s <= 100; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      sock.say('activeAssetCtx', { coin: 'BTC', ctx: ctxOf('105', '55') });
      if (s % 20 === 0) sock.say('assetCtxs', { dex: '', ctxs: [ctxOf('105', '55')] });
      sock.say('l2', l2Book('BTC', Date.now(), '105', String(10 + (s % 2))));
    }
    expect(sock.subscribed('unsubscribe trades:BTC').length).toBeGreaterThan(unsubsBefore);
    const resubMs = Date.now();

    // Upon resubscribe, exchange sends historical snapshot trades (before resubMs) + 1 fresh live trade of 2 BTC (tid=4).
    const heardBefore = tradesHeard.flatMap((e) => e.trades).length;
    sock.say('trades', [
      { coin: 'BTC', side: 'B', px: '101', sz: '2', tid: 1, time: min1 + 500 },
      { coin: 'BTC', side: 'B', px: '103', sz: '1', tid: 2, time: min1 + 10_000 },
      { coin: 'BTC', side: 'B', px: '105', sz: '2', tid: 3, time: min1 + 20_000 },
      { coin: 'BTC', side: 'B', px: '106', sz: '2', tid: 4, time: resubMs + 100 },
    ]);
    await flush();

    // Historical snapshot trades (1, 2, 3) MUST NOT be re-emitted; ONLY fresh trade 4 is emitted!
    const newlyHeard = tradesHeard.flatMap((e) => e.trades).slice(heardBefore);
    expect(newlyHeard.map((t) => t.id)).toEqual(['4']);
    // Whoever writes the trades down hears that some were missing, and then gets those as well.
    expect(taped).toEqual(['BTC heard', 'BTC 1', 'BTC silent', 'BTC heard', 'BTC 1 2 3 4']);

    // Exchange candleSnapshot now includes all trades in min1 up to resubMs (v=5), and live trade 4 adds 2 -> exact v=7 (never 10 or 12)!
    await vi.advanceTimersByTimeAsync(1_000);
    const repaired = await reader.candles({ coin: 'BTC', interval: '1m', startMs: min0, endMs: Date.now() });
    const bar1 = repaired.find((b) => b.openMs === min1);
    expect(bar1).toEqual({ openMs: min1, open: '101', high: '106', low: '101', close: '106', volume: '7' });
    reader.close();
  });
});
