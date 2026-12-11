import type { Amount } from '@intafaced/ledger-client/money';

export type VenueInstrumentType =
  | 'spot'
  | 'perpetual'
  | 'future'
  | 'option'
  | 'margin'
  | 'fx'
  | 'cfd';

export interface VenuePrecision {
  readonly price: Amount;
  readonly amount: Amount;
}

export interface VenueLimits {
  readonly minAmount: Amount;
  readonly maxAmount: Amount | null;
  readonly minCost: Amount;
  readonly maxLeverageBps: number | null;
}

export interface VenueFeeSchedule {
  readonly makerBps: number;
  readonly takerBps: number;
  readonly tier?: string;
  readonly indicative: boolean;
}

export interface VenueMarket {
  readonly venueId: string;
  readonly symbol: string;
  readonly venueSymbol: string;
  readonly type: VenueInstrumentType;
  readonly base: string;
  readonly quote: string;
  readonly settle: string | null;
  readonly active: boolean;
  readonly contractSize: Amount | null;
  readonly expiry: Date | null;
  readonly precision: VenuePrecision;
  readonly limits: VenueLimits;
  readonly fees: VenueFeeSchedule;
  readonly observedAt: Date;
}

export function unifiedSymbol(base: string, quote: string, settle?: string | null): string {
  const spot = `${base.toUpperCase()}/${quote.toUpperCase()}`;
  return settle ? `${spot}:${settle.toUpperCase()}` : spot;
}

export function parseUnifiedSymbol(symbol: string): { base: string; quote: string; settle: string | null } | null {
  const match = /^([A-Z0-9]+)\/([A-Z0-9]+)(?::([A-Z0-9]+))?$/.exec(symbol);
  if (!match) return null;
  return { base: match[1]!, quote: match[2]!, settle: match[3] ?? null };
}

export class NonPositiveTickError extends Error {
  constructor() {
    super('non-positive tick');
    this.name = 'NonPositiveTickError';
  }
}

export function roundToTick(price: Amount, tick: Amount, side: 'buy' | 'sell'): Amount {
  if (tick <= 0n) throw new NonPositiveTickError();
  const remainder = price % tick;
  if (remainder === 0n) return price;
  return side === 'buy' ? price - remainder : price - remainder + tick;
}

export function roundToLot(amount: Amount, lot: Amount): Amount {
  if (lot <= 0n) return amount;
  return amount - (amount % lot);
}

/**
 * External: The DEX a venue symbol is listed on, when the venue runs more than one: a Hyperliquid HIP-3 market keeps its
 * deployer's DEX in its symbol, lower case before a colon (`xyz:TSLA-PERP`). A symbol check tests the shape of what
 * follows the prefix (`venueSymbolBody`), so `xyz:TSLA-PERP` passes wherever `TSLA-PERP` does.
 */
const VENUE_DEX_PREFIX = /^[a-z0-9]{1,15}:/;

export function venueSymbolBody(symbol: string): string {
  return symbol.replace(VENUE_DEX_PREFIX, '');
}
