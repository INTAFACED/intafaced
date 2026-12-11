import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { MarketStateSnapshot } from '@intafaced/exchange-contract';
import { TradeError, type Market } from './types.js';
import type { PlaceOrderInput } from './trade-service.js';

export const TRADE_ICEBERG_DISPLAY_INVALID = 'trade.iceberg_display_invalid' as const;
export const TRADE_ICEBERG_SYMBOL_CAP = 'trade.iceberg_symbol_cap' as const;

const LIVE_STATUSES = ['pending', 'open', 'recovery_required', 'hold_unknown'] as const;

export interface IcebergDisplayStore {
  remember(orderId: string, userId: string, displayQty: string): Promise<void>;
  read(orderId: string): Promise<string | null>;
  oneLivePerMarket<T>(
    slot: { userId: string; marketId: string; symbol: string; clientOrderId: string | null },
    place: () => Promise<T>,
  ): Promise<T>;
}

function turnsByKey(): <T>(key: string, run: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return async (key, run) => {
    const before = tails.get(key) ?? Promise.resolve();
    const mine = before.catch(() => undefined).then(run);
    const tail = mine.catch(() => undefined);
    tails.set(key, tail);
    try {
      return await mine;
    } finally {
      if (tails.get(key) === tail) tails.delete(key);
    }
  };
}

function symbolCap(symbol: string): TradeError {
  return new TradeError(
    `${symbol}: this account already has a live iceberg on this market; cancel it or let it fill first`,
    TRADE_ICEBERG_SYMBOL_CAP,
  );
}

function assertIcebergDisplay(qty: Amount, displayQty: Amount, lotSize: Amount): void {
  if (displayQty <= 0n || displayQty >= qty || lotSize <= 0n || displayQty % lotSize !== 0n) {
    throw new TradeError(
      'iceberg displayQty must be greater than zero, smaller than the order quantity, and a multiple of the lot',
      TRADE_ICEBERG_DISPLAY_INVALID,
    );
  }
}

export function readRawDisplayQty(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const raw = (body as { displayQty?: unknown }).displayQty;
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new TradeError('iceberg displayQty must be a decimal string', TRADE_ICEBERG_DISPLAY_INVALID);
  }
  return raw;
}

export async function attachIcebergDisplay(
  deps: {
    marketBySymbol(symbol: string): Promise<Market | null>;
    lifecycleForMarket?(market: Market): MarketStateSnapshot | null | Promise<MarketStateSnapshot | null>;
  },
  input: PlaceOrderInput,
  parsed: { type: string; symbol: string },
  rawDisplay: string | undefined,
): Promise<{ input: PlaceOrderInput; displayQty: string | null; marketId: string | null }> {
  if (rawDisplay === undefined) return { input, displayQty: null, marketId: null };
  if (parsed.type !== 'limit') {
    throw new TradeError('iceberg displayQty is valid only on a limit order', TRADE_ICEBERG_DISPLAY_INVALID);
  }
  let display: Amount;
  try {
    if (rawDisplay.trim() === '') throw new Error('blank');
    display = parseAmount(rawDisplay);
  } catch {
    throw new TradeError('iceberg displayQty must be a decimal string', TRADE_ICEBERG_DISPLAY_INVALID);
  }
  const market = await deps.marketBySymbol(parsed.symbol);
  if (!market) throw new TradeError(`market ${parsed.symbol} not found`, 'trade.market_not_found');
  assertIcebergDisplay(input.qty, display, market.lotSize);
  if (!deps.lifecycleForMarket) {
    throw new TradeError('market lifecycle authority is not configured', 'trade.lifecycle_authority_unavailable');
  }
  const snapshot = await deps.lifecycleForMarket(market);
  if (!snapshot || !snapshot.allowedActions.includes('PLACE')) {
    throw new TradeError('iceberg displayQty is valid only when the market lifecycle allows PLACE', TRADE_ICEBERG_DISPLAY_INVALID);
  }
  return {
    input: Object.assign({}, input, { iceberg: true, displayQty: display }),
    displayQty: formatAmount(display),
    marketId: market.id,
  };
}

export function sqlIcebergDisplay(sql: Sql): IcebergDisplayStore {
  const turn = turnsByKey();
  return {
    async remember(orderId, userId, displayQty) {
      await sql`
        INSERT INTO order_iceberg_display (order_id, user_id, display_qty)
        VALUES (${orderId}, ${userId}, ${displayQty}::numeric)
        ON CONFLICT (order_id) DO NOTHING
      `;
    },
    async read(orderId) {
      const rows = await sql<Array<{ display_qty: string }>>`
        SELECT display_qty::text AS display_qty FROM order_iceberg_display WHERE order_id = ${orderId}
      `;
      const raw = rows[0]?.display_qty;
      return raw == null ? null : formatAmount(parseAmount(raw));
    },
    async oneLivePerMarket(slot, place) {
      return turn(`${slot.userId}:${slot.marketId}`, async () => {
        const live = await sql<Array<{ n: number }>>`
          SELECT count(*)::int AS n
          FROM order_iceberg_display d
          JOIN orders o ON o.id = d.order_id
          WHERE d.user_id = ${slot.userId} AND o.user_id = ${slot.userId} AND o.market_id = ${slot.marketId}
            AND o.client_order_id IS DISTINCT FROM ${slot.clientOrderId}
            AND o.status::text IN ${sql([...LIVE_STATUSES])}
        `;
        if ((live[0]?.n ?? 0) > 0) throw symbolCap(slot.symbol);
        return place();
      });
    },
  };
}

export function memoryIcebergDisplay(
  opts: { liveOn?: (userId: string, marketId: string) => ReadonlyArray<{ id: string; clientOrderId: string }> } = {},
): IcebergDisplayStore {
  const byId = new Map<string, string>();
  const turn = turnsByKey();
  return {
    async oneLivePerMarket(slot, place) {
      return turn(`${slot.userId}:${slot.marketId}`, async () => {
        const live = opts.liveOn?.(slot.userId, slot.marketId) ?? [];
        if (live.some((o) => byId.has(o.id) && o.clientOrderId !== slot.clientOrderId)) throw symbolCap(slot.symbol);
        return place();
      });
    },
    async remember(orderId, _userId, displayQty) {
      if (!byId.has(orderId)) byId.set(orderId, displayQty);
    },
    async read(orderId) {
      return byId.get(orderId) ?? null;
    },
  };
}
