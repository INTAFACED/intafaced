import { refuseIfMarkAged } from './accepted-mark.js';
import { isValidPositivePrice, parseDecimalString } from './decimal.js';
import { NOTIFY_PRICE_SOURCE_UNAVAILABLE, type AlertPriceSide, type MarkQuote, type MarkSource } from './types.js';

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
  readonly timestamp?: number | null;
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

export function createTradeHttpMarkSource(options: TradeHttpMarkOptions): MarkSource {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const marketCacheMs = options.marketCacheMs ?? 60_000;
  const base = options.baseUrl.replace(/\/+$/, '');

  let symbolById: Map<string, string> | null = null;
  let symbolsLoadedAt = 0;

  async function loadSymbols(signal: AbortSignal): Promise<Map<string, string>> {
    const now = Date.now();
    if (symbolById && now - symbolsLoadedAt < marketCacheMs) return symbolById;

    const page = assertNotifyMarketsListLimit(options.marketsLimit);
    const res = await doFetch(`${base}/api/v1/markets?limit=${encodeURIComponent(String(page))}`, { signal });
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

  async function readTicker(
    marketId: string,
    now: Date,
  ): Promise<{ kind: 'body'; body: TickerRow | null; quotedAt: Date } | Extract<MarkQuote, { kind: 'unavailable' }>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let symbol: string | undefined;
      try {
        const map = await loadSymbols(controller.signal);
        symbol = map.get(marketId);
      } catch (err) {
        if (err instanceof NotifyMarketsListLimitUnsetError) {
          return {
            kind: 'unavailable',
            reason: 'refused',
            detail: NOTIFY_MARKETS_LIST_LIMIT_UNSET,
          };
        }
        return {
          kind: 'unavailable',
          reason: 'refused',
          detail: 'trade markets list unreachable — refuse rather than invent',
        };
      }
      if (!symbol) {
        return {
          kind: 'unavailable',
          reason: 'refused',
          detail: `no trade market for id ${marketId}`,
        };
      }

      const path = `${base}/api/v1/ticker/${encodeURIComponent(symbol)}`;
      let res: Response;
      try {
        res = await doFetch(path, { signal: controller.signal });
      } catch {
        return {
          kind: 'unavailable',
          reason: 'refused',
          detail: 'trade ticker unreachable — refuse rather than invent',
        };
      }
      if (!res.ok) {
        return {
          kind: 'unavailable',
          reason: 'refused',
          detail: `trade ticker HTTP ${res.status}`,
        };
      }

      let body: TickerRow | null;
      try {
        body = (await res.json()) as TickerRow | null;
      } catch {
        return {
          kind: 'unavailable',
          reason: 'refused',
          detail: 'trade ticker body unreadable',
        };
      }
      const quotedAt =
        body !== null && typeof body.timestamp === 'number' && Number.isFinite(body.timestamp) ? new Date(body.timestamp) : now;
      return { kind: 'body', body, quotedAt };
    } finally {
      clearTimeout(timer);
    }
  }

  function markOf(read: Awaited<ReturnType<typeof readTicker>>, now: Date): MarkQuote {
    if (read.kind === 'unavailable') return read;
    const priced = read.body === null ? null : priceFromTicker(read.body);
    if (!priced) {
      return {
        kind: 'unavailable',
        reason: 'stale',
        detail: 'trade ticker has no usable bid/ask/last',
      };
    }
    return refuseIfMarkAged({ kind: 'ok', price: priced.price, at: read.quotedAt }, now);
  }

  return {
    kind: 'live',
    async marketIdsBySymbol() {
      try {
        const byId = await loadSymbols(AbortSignal.timeout(timeoutMs));
        return byId.size === 0 ? null : new Map([...byId].map(([id, symbol]) => [symbol, id] as const));
      } catch {
        return null;
      }
    },
    async quote(marketId: string, at?: Date): Promise<MarkQuote> {
      const now = at ?? new Date();
      return markOf(await readTicker(marketId, now), now);
    },
    async quoteBook(marketId: string, sides: readonly AlertPriceSide[], at?: Date) {
      const now = at ?? new Date();
      const read = await readTicker(marketId, now);
      const bySide = new Map<AlertPriceSide, MarkQuote>();
      for (const side of sides) {
        if (read.kind === 'unavailable') {
          bySide.set(side, read);
          continue;
        }
        const priced = read.body === null ? null : priceFromTickerSide(read.body, side);
        bySide.set(
          side,
          priced
            ? refuseIfMarkAged({ kind: 'ok', price: priced.price, at: read.quotedAt }, now)
            : { kind: 'unavailable', reason: 'refused', detail: NOTIFY_PRICE_SOURCE_UNAVAILABLE },
        );
      }
      return { mark: markOf(read, now), sides: bySide };
    },
  };
}
