import { CaptureLog, type CaptureRecord, type VenueConnection } from '@intafaced/connect-data-lake';

export const TRADE_PRINT_KINDS = ['aggressor', 'liquidation', 'block', 'bust', 'correction', 'unknown'] as const;

export type TradePrintKind = (typeof TRADE_PRINT_KINDS)[number];

export const TRADE_PRINT_KIND_UNKNOWN: TradePrintKind = 'unknown';

const TRADE_PRINT_KIND_SET: ReadonlySet<string> = new Set(TRADE_PRINT_KINDS);

export function isTradePrintKind(value: unknown): value is TradePrintKind {
  return typeof value === 'string' && TRADE_PRINT_KIND_SET.has(value);
}

/**
 * Disclose kind only when the fill said it. Missing, null, or garbage →
 * `unknown`. Callers must not pass L2 to this function; there is no
 * book-shaped overload on purpose.
 */
export function tradePrintKindFromFill(fill: { readonly kind?: unknown }): TradePrintKind {
  return isTradePrintKind(fill.kind) ? fill.kind : TRADE_PRINT_KIND_UNKNOWN;
}

export interface TradePrint {
  readonly type: 'trade';
  readonly marketId: string;
  readonly sequence: number;
  readonly price: string;
  readonly quantity: string;
  readonly ts: string;
  readonly kind: TradePrintKind;
}

export interface FillLike {
  readonly marketId: string;
  readonly price: string;
  readonly qty: string;
  readonly sequence: number;
  readonly ts: string;
  readonly makerOrderId?: string;
  readonly takerOrderId?: string;
  readonly kind?: unknown;
}

const DECIMAL = /^\d+(\.\d{1,18})?$/;

export function tradePrintFromFill(fill: FillLike): TradePrint {
  if (typeof fill.marketId !== 'string' || fill.marketId.length === 0) {
    throw new Error('trade print requires a non-empty marketId');
  }
  if (typeof fill.price !== 'string' || !DECIMAL.test(fill.price)) {
    throw new Error('trade print price must be a non-negative decimal string');
  }
  if (typeof fill.qty !== 'string' || !DECIMAL.test(fill.qty)) {
    throw new Error('trade print quantity must be a non-negative decimal string');
  }
  if (typeof fill.sequence !== 'number' || !Number.isInteger(fill.sequence) || fill.sequence < 0) {
    throw new Error('trade print sequence must be a non-negative integer');
  }
  if (typeof fill.ts !== 'string' || fill.ts.length === 0) {
    throw new Error('trade print requires a non-empty ts');
  }

  return {
    type: 'trade',
    marketId: fill.marketId,
    sequence: fill.sequence,
    price: fill.price,
    quantity: fill.qty,
    ts: fill.ts,
    kind: tradePrintKindFromFill(fill),
  };
}

export const TRADE_PRINT_PUBLIC_KEYS = ['type', 'marketId', 'sequence', 'price', 'quantity', 'ts', 'kind'] as const;

export interface VenueFillIngest {
  readonly venueId: string;
  readonly connection: VenueConnection;
  readonly fill?: FillLike | null;
}

export interface VenueTickIngest {
  readonly venueId: string;
  readonly connection: VenueConnection;
  readonly marketId: string;
  readonly tick?: { readonly price: string; readonly quantity: string; readonly ts: string } | null;
}

export interface VenueTapeIngestResult {
  readonly record: CaptureRecord;
  readonly print: TradePrint | null;
}

export function ingestVenueFill(lake: CaptureLog, input: VenueFillIngest): VenueTapeIngestResult {
  const fill = input.fill ?? null;
  if (input.connection !== 'connected' || fill === null) {
    const record = lake.captureFill({
      venueId: input.venueId,
      marketId: fill?.marketId ?? '',
      connection: input.connection,
      fill: null,
    });
    return { record, print: null };
  }
  const print = tradePrintFromFill(fill);
  const record = lake.captureFill({
    venueId: input.venueId,
    marketId: print.marketId,
    connection: 'connected',
    fill: { price: print.price, quantity: print.quantity, ts: print.ts, sequence: print.sequence },
  });
  return { record, print };
}

export function ingestVenueTick(lake: CaptureLog, input: VenueTickIngest): CaptureRecord {
  const tick = input.tick ?? null;
  if (input.connection !== 'connected' || tick === null) {
    return lake.captureTick({
      venueId: input.venueId,
      marketId: input.marketId,
      connection: input.connection,
      tick: null,
    });
  }
  if (typeof tick.price !== 'string' || !DECIMAL.test(tick.price)) {
    throw new Error('tick price must be a non-negative decimal string');
  }
  if (typeof tick.quantity !== 'string' || !DECIMAL.test(tick.quantity)) {
    throw new Error('tick quantity must be a non-negative decimal string');
  }
  return lake.captureTick({
    venueId: input.venueId,
    marketId: input.marketId,
    connection: 'connected',
    tick: { price: tick.price, quantity: tick.quantity, ts: tick.ts },
  });
}
