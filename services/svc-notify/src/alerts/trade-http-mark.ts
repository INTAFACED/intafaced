import { isValidPositivePrice, parseDecimalString } from './decimal.js';
import type { AlertPriceSide, MarkListing, MarkQuote, MarkSource } from './types.js';
import type { VenueHttpMarkSource } from './venue-http-mark.js';

export const NOTIFY_MARKETS_LIST_LIMIT_UNSET = 'notify.markets_list_limit_unset' as const;
const NOTIFY_MARKETS_LIST_LIMIT_MAX = 500;

export class NotifyMarketsListLimitUnsetError extends Error {
  readonly code = NOTIFY_MARKETS_LIST_LIMIT_UNSET;
  constructor() {
    super(NOTIFY_MARKETS_LIST_LIMIT_UNSET);
    this.name = 'NotifyMarketsListLimitUnsetError';
  }
}

export function assertNotifyMarketsListLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new NotifyMarketsListLimitUnsetError();
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new NotifyMarketsListLimitUnsetError();
  }
  return Math.min(NOTIFY_MARKETS_LIST_LIMIT_MAX, n);
}

export type TradeHttpMarkOptions = {
  readonly baseUrl: string;
  readonly venue: VenueHttpMarkSource;
  readonly marketsLimit?: number;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly marketCacheMs?: number;
};

type MarketRow = {
  readonly id?: string;
  readonly symbol?: string;
};

type TickerRow = {
  readonly bid?: string | null;
  readonly ask?: string | null;
  readonly last?: string | null;
};

export function midDecimalString(bid: string, ask: string): string | null {
  if (!isValidPositivePrice(bid) || !isValidPositivePrice(ask)) return null;
  const pb = parseDecimalString(bid);
  const pa = parseDecimalString(ask);
  if (!pb.ok || !pa.ok || pb.negative || pa.negative) return null;
  const scale = Math.max(pb.frac.length, pa.frac.length) + 1;
  const toScaled = (p: { int: string; frac: string }) => BigInt(p.int + p.frac.padEnd(scale, '0'));
  const mid = (toScaled(pb) + toScaled(pa)) / 2n;
  if (mid <= 0n) return null;
  const raw = mid.toString().padStart(scale + 1, '0');
  const intPart = raw.slice(0, -scale).replace(/^0+(?=\d)/, '') || '0';
  const fracPart = raw.slice(-scale).replace(/0+$/, '');
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

export function priceFromTicker(body: TickerRow): { price: string; quality: 'mid' | 'last' } | null {
  if (body.bid && body.ask) {
    const mid = midDecimalString(body.bid, body.ask);
    if (mid) return { price: mid, quality: 'mid' };
  }
  if (body.last && isValidPositivePrice(body.last)) {
    return { price: body.last.trim(), quality: 'last' };
  }
  return null;
}

export function priceFromTickerSide(body: TickerRow, source: AlertPriceSide): { price: string; quality: AlertPriceSide } | null {
  const raw = body[source];
  if (typeof raw !== 'string' || !isValidPositivePrice(raw)) return null;
  return { price: raw.trim(), quality: source };
}

export type TradeHttpMarkSource = MarkSource & {
  listing(marketId: string): Promise<MarkListing>;
  marketIdsBySymbol(): Promise<ReadonlyMap<string, string> | null>;
  /** The markets an alert can watch, by symbol. Null while our list or the exchange's cannot be read. */
  watchableIdsBySymbol(): Promise<ReadonlyMap<string, string> | null>;
};

type Unavailable = Extract<MarkQuote, { kind: 'unavailable' }>;
const refused = (detail: string): Unavailable => ({ kind: 'unavailable', reason: 'refused', detail });

/** Our `BTC/USDC` is the exchange's `BTC-USDC`. */
const onVenue = (symbol: string): string => symbol.replace('/', '-');

/** An alert that names one of our own markets. We run no order book, so its price is the exchange's, on the market of the same name. */
export function createTradeHttpMarkSource(options: TradeHttpMarkOptions): TradeHttpMarkSource {
  const { venue } = options;
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const marketCacheMs = options.marketCacheMs ?? 60_000;
  const base = options.baseUrl.replace(/\/+$/, '');

  let symbolById: Map<string, string> | null = null;
  let symbolsLoadedAt = 0;

  async function loadSymbols(): Promise<Map<string, string>> {
    const now = Date.now();
    if (symbolById && now - symbolsLoadedAt < marketCacheMs) return symbolById;

    const page = assertNotifyMarketsListLimit(options.marketsLimit);
    const res = await doFetch(`${base}/api/v1/markets?limit=${encodeURIComponent(String(page))}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`markets HTTP ${res.status}`);
    }
    const body = (await res.json()) as MarketRow[];
    const map = new Map<string, string>();
    if (Array.isArray(body)) {
      for (const row of body) {
        if (typeof row?.id === 'string' && typeof row?.symbol === 'string' && row.id && row.symbol) {
          map.set(row.id, row.symbol);
        }
      }
    }
    symbolById = map;
    symbolsLoadedAt = now;
    return map;
  }

  async function venueSymbolOf(marketId: string): Promise<{ kind: 'ok'; symbol: string } | Unavailable> {
    let symbol: string | undefined;
    try {
      symbol = (await loadSymbols()).get(marketId);
    } catch (err) {
      return refused(
        err instanceof NotifyMarketsListLimitUnsetError
          ? NOTIFY_MARKETS_LIST_LIMIT_UNSET
          : 'trade markets list unreachable — refuse rather than invent',
      );
    }
    if (!symbol) return refused(`no trade market for id ${marketId}`);
    const named = onVenue(symbol);
    return (await venue.listing(named)) === 'unlisted' ? refused(`the exchange lists no market ${named}`) : { kind: 'ok', symbol: named };
  }

  async function marketIdsBySymbol(): Promise<ReadonlyMap<string, string> | null> {
    try {
      const byId = await loadSymbols();
      return byId.size === 0 ? null : new Map([...byId].map(([id, symbol]) => [symbol, id] as const));
    } catch {
      return null;
    }
  }

  return {
    kind: 'live',
    marketIdsBySymbol,
    async listing(marketId) {
      try {
        const symbol = (await loadSymbols()).get(marketId);
        return symbol ? await venue.listing(onVenue(symbol)) : 'unlisted';
      } catch {
        return 'unavailable';
      }
    },
    async watchableIdsBySymbol() {
      const all = await marketIdsBySymbol();
      if (!all) return null;
      const watchable = new Map<string, string>();
      for (const [symbol, id] of all) {
        const listing = await venue.listing(onVenue(symbol));
        if (listing === 'unavailable') return null;
        if (listing === 'listed') watchable.set(symbol, id);
      }
      return watchable;
    },
    async quote(marketId: string, at?: Date): Promise<MarkQuote> {
      const found = await venueSymbolOf(marketId);
      return found.kind === 'ok' ? venue.quote(found.symbol, at) : found;
    },
    async quoteBook(marketId: string, sides: readonly AlertPriceSide[], at?: Date) {
      const found = await venueSymbolOf(marketId);
      if (found.kind === 'ok') return venue.quoteBook(found.symbol, sides, at);
      return { mark: found, sides: new Map(sides.map((side) => [side, found] as const)) };
    },
  };
}
