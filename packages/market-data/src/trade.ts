export const TRADE_PRINT_KINDS = ['aggressor', 'liquidation', 'block', 'bust', 'correction', 'unknown'] as const;

export type TradePrintKind = (typeof TRADE_PRINT_KINDS)[number];

export const TRADE_PRINT_KIND_UNKNOWN: TradePrintKind = 'unknown';

const TRADE_PRINT_KIND_SET: ReadonlySet<string> = new Set(TRADE_PRINT_KINDS);

export function isTradePrintKind(value: unknown): value is TradePrintKind {
  return typeof value === 'string' && TRADE_PRINT_KIND_SET.has(value);
}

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
