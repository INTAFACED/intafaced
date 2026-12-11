/**
 * svc-trade's public venue market data → the mark port for alerts on the venue's markets.
 *
 * The venue door lists its markets at `GET /api/v1/venue/market-states` and prices them at `GET /api/v1/venue/tickers`, both
 * public: no credential, signed in or not, the same reads svc-ws makes (`services/svc-ws/src/venue-source.ts`). No import of
 * svc-trade and no shared table.
 *
 * A venue alert names the venue's own symbol (`BTC-PERP`). Its price is the one its source asks for, or none:
 *   mark  the venue's own mark when the row carries one (a perpetual), else mid of bid and ask, else last;
 *   bid, ask, last  that field alone, never another.
 * A symbol the tickers leave out, a door that is off, a body that cannot be read or a price older than the alert mark window
 * is `unavailable`, so the alert holds and never fires on an invented price.
 */

import { isRecord } from '@intafaced/contracts/guards';
import { refuseIfMarkAged } from './accepted-mark.js';
import { isValidPositivePrice } from './decimal.js';
import { priceFromTicker, priceFromTickerSide } from './trade-http-mark.js';
import { NOTIFY_PRICE_SOURCE_UNAVAILABLE, type AlertPriceSide, type MarkQuote, type MarkSource } from './types.js';

/** Whether the venue door lists a symbol right now. `unavailable`: the list could not be read, which is never "not listed". */
export type VenueListing = 'listed' | 'unlisted' | 'unavailable';

/** The mark port for venue markets, which can also say whether the venue lists a symbol (checked when an alert is made). */
export type VenueMarkSource = MarkSource & {
  listing(symbol: string): Promise<VenueListing>;
};

/** No venue configured: nothing is listed that can be checked, and every quote refuses. */
export const darkVenueMarks: VenueMarkSource = {
  kind: 'dark',
  async quote() {
    return { kind: 'unavailable', reason: 'dark', detail: 'no venue mark source configured — refuse rather than invent' };
  },
  async listing() {
    return 'unavailable';
  },
};

export type VenueHttpMarkOptions = {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
  /** Per-request budget. Default 3s, as the trade ticker read. */
  readonly timeoutMs?: number;
  /** How long the venue's market list is reused. */
  readonly listCacheMs?: number;
};

type VenueTickerRow = {
  readonly bid?: string | null;
  readonly ask?: string | null;
  readonly last?: string | null;
  readonly mark?: string | null;
};

type Read<T> = { readonly kind: 'ok'; readonly body: T } | Extract<MarkQuote, { kind: 'unavailable' }>;

/** One ticker row's price fields; anything that is not a string reads as absent. */
function tickerRowOf(row: Record<string, unknown>): VenueTickerRow {
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  return { bid: text(row.bid), ask: text(row.ask), last: text(row.last), mark: text(row.mark) };
}

/** The mark of one venue ticker row: the venue's own mark when it publishes one, else mid of the book, else last. */
function venueMarkOf(row: VenueTickerRow): string | null {
  if (typeof row.mark === 'string' && isValidPositivePrice(row.mark)) return row.mark.trim();
  return priceFromTicker(row)?.price ?? null;
}

export function createVenueHttpMarkSource(options: VenueHttpMarkOptions): VenueMarkSource {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const listCacheMs = options.listCacheMs ?? 60_000;
  const base = options.baseUrl.replace(/\/+$/, '');
  let listed: { at: number; symbols: ReadonlySet<string> } | null = null;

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

  async function listing(symbol: string): Promise<VenueListing> {
    const now = Date.now();
    if (!listed || now - listed.at >= listCacheMs) {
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

  async function readRow(symbol: string, now: Date): Promise<Read<{ row: VenueTickerRow; quotedAt: Date }>> {
    const read = await get('/api/v1/venue/tickers');
    if (read.kind !== 'ok') return read;
    if (!isRecord(read.body.value)) return { kind: 'unavailable', reason: 'refused', detail: 'venue tickers carry no map' };
    const row = read.body.value[symbol];
    if (!isRecord(row)) return { kind: 'unavailable', reason: 'refused', detail: `venue tickers carry no row for ${symbol}` };
    const asOf = typeof read.body.asOf === 'string' ? new Date(read.body.asOf) : null;
    const quotedAt = asOf && !Number.isNaN(asOf.getTime()) ? asOf : now;
    return { kind: 'ok', body: { row: tickerRowOf(row), quotedAt } };
  }

  function markOf(read: Awaited<ReturnType<typeof readRow>>, now: Date): MarkQuote {
    if (read.kind !== 'ok') return read;
    const price = venueMarkOf(read.body.row);
    if (price === null) return { kind: 'unavailable', reason: 'stale', detail: 'venue ticker has no usable mark/bid/ask/last' };
    return refuseIfMarkAged({ kind: 'ok', price, at: read.body.quotedAt }, now);
  }

  return {
    kind: 'live',
    listing,
    async quote(symbol: string, at?: Date): Promise<MarkQuote> {
      const now = at ?? new Date();
      return markOf(await readRow(symbol, now), now);
    },
    async quoteBook(symbol: string, sides: readonly AlertPriceSide[], at?: Date) {
      const now = at ?? new Date();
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
