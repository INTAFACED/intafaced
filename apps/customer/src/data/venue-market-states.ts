import { useMemo } from 'react';
import {
  venueChartCandlesReadSchema,
  venueMarketStatesSchema,
  venueTickersReadSchema,
  type VenueMarketState,
  type VenueMarketStates,
  type VenueTickerRow,
  type VenueTickersRead,
} from '@intafaced/contracts/trade-venue-door';
import { maintenanceOf, type MaintenanceWindowSoon } from '../shared/market-maintenance';
import { decOrNull, dec, ratio } from './decimal';
import { useDataEnv, useSource } from './hooks';
import type { Fetcher } from './poll';
import type { DataEnv } from './queries';
import { combine, constantSource, newestAsOf, type Source } from './source';
import type { Decimal, ListingState, Loadable, MarketRow, TickerRow } from './types';
import { useVenueMark, useVenueMarks, type VenueMarks } from './venue-marks';

export type { VenueMarketState, VenueMarketStates, VenueTickersRead };

export const VENUE_DOOR_OFF = 'trade.user_venue_off';

const INTERVAL_MS = 30_000;

function venueMarketStatesSource(env: DataEnv): Source<VenueMarketStates> {
  const fetcher: Fetcher<VenueMarketStates> = (signal) => env.api.rest('/venue/market-states', venueMarketStatesSchema, { signal });
  return env.poller.source('venue-market-states', fetcher, { intervalMs: INTERVAL_MS });
}

export function useVenueMarketStates(): Loadable<VenueMarketStates> {
  const env = useDataEnv();
  return useSource(useMemo(() => venueMarketStatesSource(env), [env]));
}

export function useVenueMarketStatesIf(read: boolean): Loadable<VenueMarketStates> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => (read ? venueMarketStatesSource(env) : constantSource<VenueMarketStates>({ status: 'empty' })), [env, read]),
  );
}

function venueTickersSource(env: DataEnv): Source<VenueTickersRead> {
  const fetcher: Fetcher<VenueTickersRead> = (signal) => env.api.rest('/venue/tickers', venueTickersReadSchema, { signal });
  return env.poller.source('venue-tickers', fetcher, { intervalMs: INTERVAL_MS });
}

export function moveSince(
  open: Decimal | null | undefined,
  price: Decimal | null | undefined,
): { change: Decimal; changePct: Decimal } | null {
  const from = dec(open);
  const now = dec(price);
  if (from === null || now === null) return null;
  const change = decOrNull(now - from);
  const changePct = decOrNull(ratio(now - from, from));
  return change === null || changePct === null ? null : { change, changePct };
}

export function atNewestMarks(read: Loadable<VenueTickersRead>, marks: VenueMarks | null): Loadable<VenueTickersRead> {
  if (read.status !== 'ready' || marks === null) return read;
  const value = Object.fromEntries(
    Object.entries(read.data.value).map(([symbol, row]) => {
      const mark = marks[symbol];
      return [symbol, mark === undefined ? row : { ...row, mark, ...moveSince(row.open, mark) }];
    }),
  );
  return { ...read, data: { ...read.data, value } };
}

let shared: { read: Loadable<VenueTickersRead>; marks: VenueMarks | null; marked: Loadable<VenueTickersRead> } | null = null;

export function useVenueTickers(): Loadable<VenueTickersRead> {
  return useVenueTickersIf(true);
}

export function useAtVenueMark(ticker: TickerRow | undefined): TickerRow | undefined {
  const mark = useVenueMark(ticker?.symbol ?? null);
  return useMemo(() => {
    if (!ticker || mark === null || mark === ticker.last) return ticker;
    const move = moveSince(ticker.open24h, mark);
    return { ...ticker, last: mark, ...(move ? { change24h: move.change, changePct24h: move.changePct } : {}) };
  }, [ticker, mark]);
}

export function useVenueTickersIf(read: boolean): Loadable<VenueTickersRead> {
  const env = useDataEnv();
  const marks = useVenueMarks();
  const found = useSource(
    useMemo(() => (read ? venueTickersSource(env) : constantSource<VenueTickersRead>({ status: 'empty' })), [env, read]),
  );
  return useMemo(() => {
    if (!read) return found;
    if (shared?.read !== found || shared.marks !== marks) shared = { read: found, marks, marked: atNewestMarks(found, marks) };
    return shared.marked;
  }, [read, found, marks]);
}

export function venueTickerSource(env: DataEnv, symbol: string): Source<TickerRow> {
  return combine([venueTickersSource(env)] as const, ([read]): Loadable<TickerRow> => {
    if (read.status !== 'ready') return read;
    const row = read.data.value[symbol];
    return row ? { status: 'ready', data: venueTickerRow(row), asOf: read.asOf } : { status: 'empty' };
  });
}

type VenueSparkline = { closes: Decimal[]; times: number[]; opening?: string };
const DAY_LINE = { interval: '1h', limit: 25 } as const;
const DAY_LINE_MS = 300_000;

function venueSparklinesSource(env: DataEnv, symbols: readonly string[]): Source<Record<string, VenueSparkline>> {
  const wanted = [...new Set(symbols)];
  if (wanted.length === 0) return constantSource<Record<string, VenueSparkline>>({ status: 'empty' });
  const reads = wanted.map((symbol) =>
    env.poller.source(
      `venue-day-line:${symbol}`,
      (signal) => env.api.rest('/venue/chart-candles', venueChartCandlesReadSchema, { query: { symbol, ...DAY_LINE }, signal }),
      { intervalMs: DAY_LINE_MS },
    ),
  );
  return combine(reads, (snaps): Loadable<Record<string, VenueSparkline>> => {
    const lines = snaps.flatMap((snap, i): [string, VenueSparkline][] =>
      snap.status === 'ready' && snap.data.value.length > 1
        ? [
            [
              wanted[i]!,
              {
                opening: snap.data.value[0]?.openPrice,
                closes: snap.data.value.map((candle) => candle.closePrice),
                times: snap.data.value.map((c) => Date.parse(c.openAt)),
              },
            ],
          ]
        : [],
    );
    if (lines.length === 0 && snaps.some((snap) => snap.status === 'loading')) return { status: 'loading' };
    return { status: 'ready', data: Object.fromEntries(lines), asOf: newestAsOf(snaps) };
  });
}

export function useVenueSparklines(symbols: readonly string[]): Loadable<Record<string, VenueSparkline>> {
  const env = useDataEnv();
  const key = [...new Set(symbols)].join(',');
  return useSource(useMemo(() => venueSparklinesSource(env, key ? key.split(',') : []), [env, key]));
}

export function venueTickerRow(t: VenueTickerRow): TickerRow {
  return {
    symbol: t.symbol,
    last: t.last ?? t.mark ?? null,
    lastAt: t.last === null ? null : (t.lastAt ?? null),
    bid: t.bid,
    ask: t.ask,
    open24h: t.open ?? null,
    high24h: t.high,
    low24h: t.low,
    change24h: t.change ?? null,
    changePct24h: t.changePct ?? null,
    baseVolume24h: t.baseVolume,
    quoteVolume24h: t.quoteVolume,
    windowStart: null,
    source: 'server',
  };
}

export const venueDoorOff = (load: Loadable<unknown>): boolean => load.status === 'refused' && load.code === VENUE_DOOR_OFF;

export type VenueModeKey = 'OPEN' | 'PRELAUNCH' | 'LIMIT_ONLY' | 'HALTED' | 'CANCEL_ONLY' | 'REDUCE_ONLY' | 'DELISTING';

export function venueModeOf(m: VenueMarketState): VenueModeKey | null {
  if (m.listing.delisted || m.status === 'delisted') return 'DELISTING';
  if (m.listing.routing === 'stop') return 'HALTED';
  if (!m.listing.open) return 'PRELAUNCH';
  if (m.status === null) return null;
  if (m.status === 'halted') return 'HALTED';
  if (m.status === 'cancel_only') return 'CANCEL_ONLY';
  if (m.session.known && m.session.value.state === 'closed') return 'HALTED';
  if (m.status === 'limit_only') return 'LIMIT_ONLY';
  if (m.listing.routing === 'close_only') return 'REDUCE_ONLY';
  return 'OPEN';
}

function venueListingOf(m: VenueMarketState): ListingState {
  if (!m.listing.open) return 'upcoming';
  if (m.listing.delisted || m.status === 'delisted') return 'delisted';
  if (m.listing.delistsAt !== null) return 'delisting';
  return venueModeOf(m) === 'OPEN' ? 'open' : 'halted';
}

export function venueMarketRow(m: VenueMarketState): MarketRow {
  const listing = venueListingOf(m);
  return {
    symbol: m.symbol,
    base: m.baseAsset,
    quote: m.quoteAsset,
    orderable: listing === 'open' && m.assetClass !== 'equity',
    tickSize: m.tickSize,
    lotSize: m.lotSize,
    minAmount: null,
    listedAt: m.listing.opensAt,
    listing,
    delistsAt: m.listing.delistsAt,
    assetClass: m.assetClass ?? null,
    venue: true,
    ...(m.zone === 'higher_risk' || m.status === 'limit_only' ? { limitOnly: true as const } : {}),
  };
}

export function venueListingStatuses(states: VenueMarketStates): Readonly<
  Record<
    string,
    {
      separateFromSpot: boolean;
      sessionOpen: boolean | null;
      opensAt: number | null;
      maintenance: MaintenanceWindowSoon | null;
    }
  >
> {
  const out: Record<
    string,
    { separateFromSpot: boolean; sessionOpen: boolean | null; opensAt: number | null; maintenance: MaintenanceWindowSoon | null }
  > = {};
  for (const m of states.value.markets) {
    const sess = m.session.known ? m.session.value : null;
    const shut = sess?.state === 'closed';
    const reopens = shut && sess?.reopensAt ? Date.parse(sess.reopensAt) : Number.NaN;
    out[m.symbol] = {
      separateFromSpot: false,
      sessionOpen: sess ? !shut : null,
      opensAt: Number.isNaN(reopens) ? null : reopens,
      maintenance: maintenanceOf(m.upcomingMaintenance),
    };
  }
  return out;
}
