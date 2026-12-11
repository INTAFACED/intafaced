import type { ApiClient } from '../shared/api';
import { balancesFetcher, marketsFetcher, ohlcvFetcher, tickerFetcher, tickersFetcher } from './fetchers';
import {
  classOf,
  closesOf,
  computeMovers,
  DENSE_SPARKLINE_POINTS,
  DERIVATION_MARKET_CAP,
  derive24h,
  FINE_SPARKLINE,
  forwardFill,
  mergeTicker,
  PAR_ASSETS,
  sparklineFor,
  TIMEFRAME_MS,
  valuePortfolio,
  type BalanceEntry,
  type OhlcvRow,
  type RawTicker,
  serverHas24h,
} from './derive';
import { dec } from './decimal';
import type { Poller } from './poll';
import { blockingState, combine, constantSource, newestAsOf, switchMap, type Source } from './source';
import type { Candle, Decimal, Loadable, MarketRow, Movers, PortfolioSummary, TickerRow, Timeframe } from './types';

export interface DataEnv {
  poller: Poller;
  api: ApiClient;
  userId: string | null;
  now?: () => number;
}

export interface IntervalOption {
  intervalMs?: number;
}

const INTERVALS = {
  markets: 300_000,
  tickers: 10_000,
  ticker: 5_000,
  balances: 30_000,
  derivation: 60_000,
  candles: 30_000,
} as const;

const nowOf = (env: DataEnv) => (env.now ?? Date.now)();

const DERIVATION_CANDLES = 25;
const REFUSED_SIGNED_OUT: Loadable<never> = { status: 'refused', code: 'auth.required' };

function allMarketsSource(env: DataEnv): Source<MarketRow[]> {
  return env.poller.source('markets', marketsFetcher(env.api), { intervalMs: INTERVALS.markets });
}

export function marketsSource(env: DataEnv, options: { includeClosed?: boolean } = {}): Source<MarketRow[]> {
  return combine([allMarketsSource(env)], ([markets]) => {
    if (markets.status !== 'ready') return markets as Loadable<never>;
    const rows = options.includeClosed ? markets.data : markets.data.filter((m) => m.orderable);
    return rows.length === 0 ? { status: 'empty' } : { status: 'ready', data: rows, asOf: markets.asOf };
  });
}

function rawTickersSource(env: DataEnv, intervalMs: number): Source<Record<string, RawTicker>> {
  return env.poller.source('tickers', tickersFetcher(env.api), { intervalMs });
}

function hourlySource(env: DataEnv, symbol: string): Source<OhlcvRow[]> {
  return env.poller.source(`ohlcv:${symbol}:1h:${DERIVATION_CANDLES}`, ohlcvFetcher(env.api, symbol, '1h', DERIVATION_CANDLES), {
    intervalMs: INTERVALS.derivation,
  });
}

function fineSource(env: DataEnv, symbol: string): Source<OhlcvRow[]> {
  const { timeframe, limit } = FINE_SPARKLINE;
  return env.poller.source(`ohlcv:${symbol}:${timeframe}:${limit}`, ohlcvFetcher(env.api, symbol, timeframe, limit), {
    intervalMs: INTERVALS.derivation,
  });
}

const orderableCount = (markets: readonly MarketRow[]) => markets.filter((m) => m.orderable).length;

function symbolsToDerive(raw: Readonly<Record<string, RawTicker>>, markets: readonly MarketRow[]): string[] {
  if (orderableCount(markets) > DERIVATION_MARKET_CAP) return [];
  const open = new Set(markets.filter((m) => m.orderable).map((m) => m.symbol));
  return Object.keys(raw)
    .filter((symbol) => open.has(symbol) && !serverHas24h(raw[symbol]!))
    .sort();
}

function statsFrom(snaps: ReadonlyArray<Loadable<OhlcvRow[]>>, symbols: readonly string[], nowMs: number) {
  const stats = new Map<string, ReturnType<typeof derive24h>>();
  symbols.forEach((symbol, i) => {
    const snap = snaps[i];
    stats.set(symbol, snap && snap.status === 'ready' ? derive24h(snap.data, nowMs) : null);
  });
  return stats;
}

export function tickersSource(env: DataEnv, options: IntervalOption = {}): Source<Record<string, TickerRow>> {
  const raw = rawTickersSource(env, options.intervalMs ?? INTERVALS.tickers);
  return switchMap(
    allMarketsSource(env),
    (markets) => `${orderableCount(markets)}:${markets.map((m) => m.symbol).join(',')}`,
    (markets) =>
      switchMap(
        raw,
        (rawMap) => symbolsToDerive(rawMap, markets).join(','),
        (rawMap) => {
          const symbols = symbolsToDerive(rawMap, markets);
          const candles = symbols.map((symbol) => hourlySource(env, symbol));
          return combine([raw, ...candles] as const, (all) => {
            const [rawSnap, ...candleSnaps] = all;
            if (rawSnap.status !== 'ready') return rawSnap as Loadable<never>;
            if (candleSnaps.some((s) => s.status === 'loading')) return { status: 'loading' };
            const stats = statsFrom(candleSnaps, symbols, nowOf(env));
            const rows: Record<string, TickerRow> = {};
            for (const [symbol, ticker] of Object.entries(rawSnap.data)) rows[symbol] = mergeTicker(ticker, stats.get(symbol) ?? null);
            return { status: 'ready', data: rows, asOf: newestAsOf(all) };
          });
        },
      ),
  );
}

export function tickerSource(env: DataEnv, symbol: string, options: IntervalOption = {}): Source<TickerRow> {
  const raw = env.poller.source(`ticker:${symbol}`, tickerFetcher(env.api, symbol), { intervalMs: options.intervalMs ?? INTERVALS.ticker });
  return switchMap(
    raw,
    (ticker) => String(serverHas24h(ticker)),
    (ticker) => {
      const candles = serverHas24h(ticker) ? [] : [hourlySource(env, symbol)];
      return combine([raw, ...candles] as const, (all) => {
        const [rawSnap, candleSnap] = all;
        if (rawSnap.status !== 'ready') return rawSnap as Loadable<never>;
        if (candleSnap?.status === 'loading') return { status: 'loading' };
        const stats = candleSnap?.status === 'ready' ? derive24h(candleSnap.data, nowOf(env)) : null;
        return { status: 'ready', data: mergeTicker(rawSnap.data, stats), asOf: newestAsOf(all) };
      });
    },
  );
}

export function sparklinesSource(env: DataEnv, symbols: readonly string[]): Source<Record<string, Decimal[]>> {
  const wanted = [...new Set(symbols)];
  if (wanted.length === 0) return constantSource<Record<string, Decimal[]>>({ status: 'empty' });
  const raw = rawTickersSource(env, INTERVALS.derivation);
  const key = wanted.join(',');
  return switchMap(
    allMarketsSource(env),
    (markets) => `${key}|${orderableCount(markets)}`,
    (markets) =>
      switchMap(
        raw,
        (rawMap) => `${needSparkline(rawMap, wanted, markets).join(',')}|${needFineSparkline(rawMap, wanted, markets).join(',')}`,
        (rawMap) => {
          const need = needSparkline(rawMap, wanted, markets);
          const needFine = needFineSparkline(rawMap, wanted, markets);
          const candles = [...need.map((symbol) => hourlySource(env, symbol)), ...needFine.map((symbol) => fineSource(env, symbol))];
          return combine([raw, ...candles] as const, (all) => {
            const [rawSnap, ...candleSnaps] = all;
            if (rawSnap.status !== 'ready') return rawSnap as Loadable<never>;
            if (candleSnaps.some((s) => s.status === 'loading')) return { status: 'loading' };
            const hourlySnaps = candleSnaps.slice(0, need.length);
            const fineSnaps = candleSnaps.slice(need.length);
            const stats = statsFrom(hourlySnaps, need, nowOf(env));
            const out: Record<string, Decimal[]> = {};
            for (const symbol of wanted) {
              const fineIndex = needFine.indexOf(symbol);
              const fineSnap = fineIndex >= 0 ? fineSnaps[fineIndex] : undefined;
              const fine =
                fineSnap && fineSnap.status === 'ready'
                  ? closesOf(fineSnap.data, TIMEFRAME_MS[FINE_SPARKLINE.timeframe], FINE_SPARKLINE.limit, nowOf(env))
                  : null;
              const points = sparklineFor(tickerOf(rawSnap.data, symbol), stats.get(symbol) ?? null, fine);
              if (points) out[symbol] = points;
            }
            return { status: 'ready', data: out, asOf: newestAsOf(all) };
          });
        },
      ),
  );
}

function tickerOf(raw: Readonly<Record<string, RawTicker>>, symbol: string): RawTicker | undefined {
  return raw[symbol] ?? (symbol.includes('-') ? raw[symbol.replace('-', '/')] : undefined);
}

function needSparkline(raw: Readonly<Record<string, RawTicker>>, wanted: readonly string[], markets: readonly MarketRow[]): string[] {
  if (orderableCount(markets) > DERIVATION_MARKET_CAP) return [];
  const open = new Set(markets.filter((m) => m.orderable).map((m) => m.symbol));
  return wanted
    .filter((symbol) => open.has(symbol) && symbol in raw && !(raw[symbol]!.sparkline && raw[symbol]!.sparkline!.length >= 2))
    .sort();
}

function needFineSparkline(raw: Readonly<Record<string, RawTicker>>, wanted: readonly string[], markets: readonly MarketRow[]): string[] {
  if (orderableCount(markets) > DERIVATION_MARKET_CAP) return [];
  const open = new Set(markets.filter((m) => m.orderable).map((m) => m.symbol));
  return wanted
    .filter((symbol) => {
      const points = raw[symbol]?.sparkline?.length ?? 0;
      return open.has(symbol) && points >= 2 && points < DENSE_SPARKLINE_POINTS;
    })
    .sort();
}

export function moversSource(env: DataEnv, limit: number): Source<Movers> {
  return combine([tickersSource(env), allMarketsSource(env)] as const, ([tickers, markets]) => {
    const blocked = blockingState([tickers, markets]);
    if (blocked) return blocked;
    if (tickers.status !== 'ready' || markets.status !== 'ready') return { status: 'loading' };
    const movers = computeMovers(
      tickers.data,
      markets.data.filter((m) => m.orderable),
      limit,
    );
    if (movers.gainers.length === 0 && movers.losers.length === 0) return { status: 'empty' };
    return { status: 'ready', data: movers, asOf: newestAsOf([tickers, markets]) };
  });
}

export function candlesSource(
  env: DataEnv,
  symbol: string,
  timeframe: Timeframe,
  limit: number,
  options: IntervalOption = {},
): Source<Candle[]> {
  const rows = env.poller.source(`ohlcv:${symbol}:${timeframe}:${limit}`, ohlcvFetcher(env.api, symbol, timeframe, limit), {
    intervalMs: options.intervalMs ?? INTERVALS.candles,
  });
  const stepMs = TIMEFRAME_MS[timeframe];
  return combine([rows], ([snap]) => {
    if (snap.status !== 'ready') return snap as Loadable<never>;
    const nowMs = nowOf(env);
    const fromMs = Math.floor(nowMs / stepMs) * stepMs - (limit - 1) * stepMs;
    const candles = forwardFill(snap.data, { stepMs, nowMs, fromMs }).slice(-limit);
    return candles.length === 0 ? { status: 'empty' } : { status: 'ready', data: candles, asOf: snap.asOf };
  });
}

function balancesSource(env: DataEnv): Source<Record<string, BalanceEntry>> {
  if (!env.userId) return constantSource(REFUSED_SIGNED_OUT);
  return env.poller.source(`balance:${env.userId}`, balancesFetcher(env.api), { intervalMs: INTERVALS.balances });
}

const heldNonPar = (balances: Readonly<Record<string, BalanceEntry>>) =>
  Object.entries(balances).some(
    ([asset, entry]) => !PAR_ASSETS.has(asset.toUpperCase()) && classOf(asset) === 'crypto' && (dec(entry.total) ?? 0n) > 0n,
  );

export function portfolioSource(env: DataEnv): Source<PortfolioSummary> {
  const balances = balancesSource(env);
  return switchMap(
    balances,
    (held) => String(heldNonPar(held)),
    (held) => {
      if (!heldNonPar(held)) {
        return combine([balances], ([b]) => {
          if (b.status !== 'ready') return b as Loadable<never>;
          return {
            status: 'ready',
            data: valuePortfolio({ balances: b.data, markets: [], tickers: {}, nowMs: nowOf(env), asOf: b.asOf }),
            asOf: b.asOf,
          };
        });
      }
      return combine([balances, allMarketsSource(env), tickersSource(env)] as const, ([b, markets, tickers]) => {
        const blocked = blockingState([b, markets, tickers]);
        if (blocked) return blocked;
        if (b.status !== 'ready' || markets.status !== 'ready' || tickers.status !== 'ready') return { status: 'loading' };
        const asOf = newestAsOf([b, markets, tickers]);
        return {
          status: 'ready',
          data: valuePortfolio({ balances: b.data, markets: markets.data, tickers: tickers.data, nowMs: nowOf(env), asOf }),
          asOf,
        };
      });
    },
  );
}
