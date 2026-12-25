import { WAIT_FRAME_MS } from '@intafaced/contracts/alert-wait';
import { isRecord } from '@intafaced/contracts/guards';
import { venueChartCandlesReadSchema } from '@intafaced/contracts/trade-venue-door';
import { refuseIfMarkAged } from './accepted-mark.js';
import { isValidPositivePrice } from './decimal.js';
import { priceFromTicker, priceFromTickerSide } from './trade-http-mark.js';
import { NOTIFY_PRICE_SOURCE_UNAVAILABLE, type AlertPriceSide, type MarkListing, type MarkQuote, type MarkSource } from './types.js';
import type { CandleReader, Exchange } from './waits.js';

export type VenueMarkSource = MarkSource & {
  listing(symbol: string): Promise<MarkListing>;
  readonly candles: CandleReader;
  /** Read again each time, so that a change of exchange is never missed. Null: nobody can say which one it is. */
  exchange(): Promise<Exchange | null>;
};

export type VenueHttpMarkSource = VenueMarkSource & Required<Pick<MarkSource, 'quoteBook'>>;

export const darkVenueMarks: VenueMarkSource = {
  kind: 'dark',
  async quote() {
    return { kind: 'unavailable', reason: 'dark', detail: 'no venue mark source configured — refuse rather than invent' };
  },
  async listing() {
    return 'unavailable';
  },
  async candles() {
    return { kind: 'unavailable', detail: 'no venue candle source configured' };
  },
  async exchange() {
    return null;
  },
};

export const VENUE_TICKERS_CACHE_MS = 900;

export type VenueHttpMarkOptions = {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly listCacheMs?: number;
  readonly tickersCacheMs?: number;
  readonly clock?: () => number;
};

type VenueTickerRow = {
  readonly bid?: string | null;
  readonly ask?: string | null;
  readonly last?: string | null;
  readonly mark?: string | null;
};

type VenueTickersBody = {
  readonly value: Record<string, unknown>;
  readonly asOf?: unknown;
  readonly venueId?: unknown;
};

type Read<T> = { readonly kind: 'ok'; readonly body: T } | Extract<MarkQuote, { kind: 'unavailable' }>;

function tickerRowOf(row: Record<string, unknown>): VenueTickerRow {
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  return { bid: text(row.bid), ask: text(row.ask), last: text(row.last), mark: text(row.mark) };
}

function venueMarkOf(row: VenueTickerRow): string | null {
  if (typeof row.mark === 'string' && isValidPositivePrice(row.mark)) return row.mark.trim();
  return priceFromTicker(row)?.price ?? null;
}

export function createVenueHttpMarkSource(options: VenueHttpMarkOptions): VenueHttpMarkSource {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const listCacheMs = options.listCacheMs ?? 60_000;
  const tickersCacheMs = options.tickersCacheMs ?? VENUE_TICKERS_CACHE_MS;
  const clock = options.clock ?? Date.now;
  const base = options.baseUrl.replace(/\/+$/, '');
  let listed: { at: number; symbols: ReadonlySet<string> } | null = null;
  let cachedTickers: { at: number; body: VenueTickersBody } | null = null;
  let inFlightTickers: Promise<Read<VenueTickersBody>> | null = null;

  async function get(path: string): Promise<Read<Record<string, unknown>>> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      return { kind: 'unavailable', reason: 'refused', detail: `venue ${path} unreachable — refuse rather than invent` };
    }
    if (!res.ok) return { kind: 'unavailable', reason: 'refused', detail: `venue ${path} HTTP ${res.status}` };
    const body: unknown = await res.json().catch(() => null);
    if (!isRecord(body)) return { kind: 'unavailable', reason: 'refused', detail: `venue ${path} body unreadable` };
    return { kind: 'ok', body };
  }

  async function exchange(): Promise<Exchange | null> {
    const read = await get('/api/v1/venue/market-states');
    const venue = read.kind === 'ok' && isRecord(read.body.value) ? read.body.value.venue : null;
    return isRecord(venue) && typeof venue.id === 'string' ? { id: venue.id, practice: venue.practice === true } : null;
  }

  async function listing(symbol: string): Promise<MarkListing> {
    const now = clock();
    if (!listed || now < listed.at || now - listed.at >= listCacheMs) {
      const read = await get('/api/v1/venue/market-states');
      if (read.kind !== 'ok') return 'unavailable';
      const markets = isRecord(read.body.value) ? read.body.value.markets : undefined;
      if (!Array.isArray(markets)) return 'unavailable';
      const symbols = new Set<string>();
      for (const m of markets) if (isRecord(m) && typeof m.symbol === 'string' && m.symbol !== '') symbols.add(m.symbol);
      if (symbols.size === 0) return 'unavailable';
      listed = { at: now, symbols };
    }
    return listed.symbols.has(symbol) ? 'listed' : 'unlisted';
  }

  function readTickers(): Promise<Read<VenueTickersBody>> {
    const nowMs = clock();
    if (tickersCacheMs > 0 && cachedTickers && nowMs >= cachedTickers.at && nowMs - cachedTickers.at < tickersCacheMs) {
      return Promise.resolve({ kind: 'ok', body: cachedTickers.body });
    }
    if (inFlightTickers) return inFlightTickers;
    const startedAt = nowMs;
    inFlightTickers = (async (): Promise<Read<VenueTickersBody>> => {
      try {
        const read = await get('/api/v1/venue/tickers');
        if (read.kind !== 'ok') {
          cachedTickers = null;
          return read;
        }
        const { value, asOf, venueId } = read.body;
        if (!isRecord(value)) {
          cachedTickers = null;
          return { kind: 'unavailable', reason: 'refused', detail: 'venue tickers carry no map' };
        }
        const body: VenueTickersBody = { value, asOf, venueId };
        if (tickersCacheMs > 0) cachedTickers = { at: startedAt, body };
        return { kind: 'ok', body };
      } finally {
        inFlightTickers = null;
      }
    })();
    return inFlightTickers;
  }

  async function readRow(symbol: string, now: Date): Promise<Read<{ row: VenueTickerRow; quotedAt: Date; venueId?: string }>> {
    const read = await readTickers();
    if (read.kind !== 'ok') return read;
    const row = read.body.value[symbol];
    if (!isRecord(row)) return { kind: 'unavailable', reason: 'refused', detail: `venue tickers carry no row for ${symbol}` };
    const asOf = typeof read.body.asOf === 'string' ? new Date(read.body.asOf) : null;
    const quotedAt = asOf && !Number.isNaN(asOf.getTime()) ? asOf : now;
    const { venueId } = read.body;
    return { kind: 'ok', body: { row: tickerRowOf(row), quotedAt, ...(typeof venueId === 'string' ? { venueId } : {}) } };
  }

  function markOf(read: Awaited<ReturnType<typeof readRow>>, now: Date): MarkQuote {
    if (read.kind !== 'ok') return read;
    const price = venueMarkOf(read.body.row);
    if (price === null) return { kind: 'unavailable', reason: 'stale', detail: 'venue ticker has no usable mark/bid/ask/last' };
    const { quotedAt, venueId } = read.body;
    return refuseIfMarkAged({ kind: 'ok', price, at: quotedAt, ...(venueId ? { venueId } : {}) }, now);
  }

  const candles: CandleReader = async (symbol, interval, { since, before }) => {
    const step = interval === '1m' ? 60_000 : WAIT_FRAME_MS[interval];
    const query = new URLSearchParams({
      symbol,
      interval,
      limit: String(Math.max(1, Math.ceil((before.getTime() - since.getTime()) / step))),
      since: since.toISOString(),
      before: before.toISOString(),
    });
    const read = await get(`/api/v1/venue/chart-candles?${query.toString()}`);
    if (read.kind !== 'ok') return { kind: 'unavailable', detail: read.detail ?? read.reason };
    const parsed = venueChartCandlesReadSchema.safeParse(read.body);
    if (!parsed.success) return { kind: 'unavailable', detail: 'venue chart-candles body unreadable' };
    return {
      kind: 'ok',
      venueId: parsed.data.venueId,
      asOf: new Date(parsed.data.asOf),
      candles: parsed.data.value.map((c) => ({ openAt: new Date(c.openAt), high: c.highPrice, low: c.lowPrice, close: c.closePrice })),
    };
  };

  return {
    kind: 'live',
    listing,
    candles,
    exchange,
    async quote(symbol: string, at?: Date): Promise<MarkQuote> {
      const now = at ?? new Date(clock());
      return markOf(await readRow(symbol, now), now);
    },
    async quoteBook(symbol: string, sides: readonly AlertPriceSide[], at?: Date) {
      const now = at ?? new Date(clock());
      const read = await readRow(symbol, now);
      const bySide = new Map<AlertPriceSide, MarkQuote>();
      for (const side of sides) {
        if (read.kind !== 'ok') {
          bySide.set(side, read);
          continue;
        }
        const priced = priceFromTickerSide(read.body.row, side);
        bySide.set(
          side,
          priced
            ? refuseIfMarkAged({ kind: 'ok', price: priced.price, at: read.body.quotedAt }, now)
            : { kind: 'unavailable', reason: 'refused', detail: NOTIFY_PRICE_SOURCE_UNAVAILABLE },
        );
      }
      return { mark: markOf(read, now), sides: bySide };
    },
  };
}
