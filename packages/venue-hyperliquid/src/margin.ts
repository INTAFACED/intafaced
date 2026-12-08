import { abs, add, div, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  liquidationPriceOf,
  maintenanceMarginOf,
  type DeductedMarginTier,
  type LiquidationPrice,
  type UserVenueMarginTier,
} from '@intafaced/venue-contracts';
import { BPS_PER_X, amt, arr, int, obj, type Json } from './core.js';

/**
 * Hyperliquid's margin tiers, and the price it would liquidate a position at once an order fills. Its rules: the
 * margin-tiers and liquidations pages (https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-tiers, read 5 Dec
 * 2026), checked against the positions it reports on the test network (`margin.recorded.test.ts`).
 */
export type HlMarginTier = UserVenueMarginTier & DeductedMarginTier;

type MarginTables = ReadonlyMap<number, readonly { readonly from: Amount; readonly maxLeverage: number }[]>;

/** "For IDs less than 50, there is a single tier with max leverage equal to the ID." */
const FIRST_LISTED_TABLE = 50;
/** A maintenance rate is kept to 8 decimals, rounded up: 3x is 16.666667%. */
const RATE_STEP = parseAmount('0.00000001');

/** `meta.marginTables`, by id; none where the listing carries no tables. */
export function marginTablesOf(raw: Json | undefined): MarginTables {
  const tables = new Map<number, { from: Amount; maxLeverage: number }[]>();
  if (raw === undefined) return tables;
  for (const entry of arr(raw, 'marginTables')) {
    const [id, table] = arr(entry, 'marginTables[]');
    const tiers = arr(obj(table, 'margin table').marginTiers, 'marginTiers').map((t) => {
      const tier = obj(t, 'margin tier');
      return { from: amt(tier.lowerBound, 'lowerBound'), maxLeverage: int(tier.maxLeverage, 'tier maxLeverage') };
    });
    tables.set(int(id, 'margin table id'), tiers);
  }
  return tables;
}

/**
 * The tiers of one `meta.universe` entry, lowest notional first: the maintenance rate is half the initial margin rate at
 * the tier's most leverage, and each deduction keeps the requirement continuous across its tier's lower bound. Null where
 * the entry names no table, or one the listing does not carry: never a tier of ours.
 */
export function marginTiersOf(entry: { [key: string]: Json }, tables: MarginTables): readonly HlMarginTier[] | null {
  if (typeof entry.marginTableId !== 'number') return null;
  const id = int(entry.marginTableId, 'marginTableId');
  const table = tables.get(id) ?? (id > 0 && id < FIRST_LISTED_TABLE ? [{ from: ZERO, maxLeverage: id }] : null);
  if (!table || table.length === 0) return null;
  let rate = ZERO;
  let deduction = ZERO;
  return table.map(({ from, maxLeverage }): HlMarginTier => {
    const half = div(parseAmount('1'), parseAmount(String(2 * maxLeverage)), 'ceil');
    const next = ((half + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    deduction = add(deduction, mul(from, sub(next, rate), 'floor'));
    rate = next;
    return { fromNotional: from, maxLeverageBps: maxLeverage * BPS_PER_X, maintenanceRate: rate, maintenanceDeduction: deduction };
  });
}

/** An account's position on one coin as `clearinghouseState` reports it, long above zero and short below. */
export interface HlHeldPosition {
  readonly size: Amount;
  /** Its value at the mark, signed as `size`. */
  readonly value: Amount;
  /** The cash behind an isolated position (`leverage.rawUsd`), or null for a cross one. */
  readonly isolatedCash: Amount | null;
}

const FLAT: HlHeldPosition = { size: ZERO, value: ZERO, isolatedCash: null };

/** The position on `coin`; flat with none, and null where the answer leaves out a figure it is worked out from. */
export function heldPosition(state: { [key: string]: Json }, coin: string): HlHeldPosition | null {
  for (const ap of arr(state.assetPositions, 'assetPositions')) {
    const p = obj(obj(ap, 'assetPosition').position, 'position');
    if (p.coin !== coin) continue;
    const size = amt(p.szi, 'szi');
    if (p.positionValue === undefined || p.leverage === undefined) return null;
    const value = abs(amt(p.positionValue, 'positionValue'));
    const leverage = obj(p.leverage, 'position leverage');
    const isolated = leverage.type === 'isolated';
    if (isolated && leverage.rawUsd === undefined) return null;
    return { size, value: size < ZERO ? -value : value, isolatedCash: isolated ? amt(leverage.rawUsd, 'rawUsd') : null };
  }
  return FLAT;
}

export interface LiquidationAfterFill {
  readonly tiers: readonly HlMarginTier[];
  readonly held: HlHeldPosition;
  readonly order: {
    readonly side: 'buy' | 'sell';
    readonly amount: Amount;
    /** What the order trades for in all, in the quote asset, and the fees on it. */
    readonly cost: Amount;
    readonly fees: Amount;
    readonly reduceOnly: boolean;
  };
  /** Isolated at this leverage, or cross with what the account's cross positions can lose now (`crossAvailable`). */
  readonly margin: { readonly mode: 'isolated'; readonly leverageX: number } | { readonly mode: 'cross'; readonly available: Amount };
  readonly priceStep: Amount;
}

/**
 * The liquidation price the venue will report once the order has filled in full. The venue takes an order's fees from the
 * margin behind it, adds an isolated order's own margin to its position's, and frees a closed share of it pro rata.
 * Not known when the order leaves no position; none (the venue then reports `liquidationPx: null`) for a long no fall can
 * liquidate.
 */
export function liquidationAfterFill({ tiers, held, order, margin, priceStep }: LiquidationAfterFill): LiquidationPrice {
  const opposes = held.size !== ZERO && held.size > ZERO === (order.side === 'sell');
  const closes = opposes ? min(abs(held.size), order.amount) : ZERO;
  const amount = order.reduceOnly ? closes : order.amount;
  const share = (of: Amount, part: Amount) => div(mul(of, part, 'ceil'), order.amount, 'ceil');
  const signed = (x: Amount) => (order.side === 'buy' ? x : -x);
  const size = add(held.size, signed(amount));

  let cash: Amount;
  if (margin.mode === 'cross') {
    const own = maintenanceMarginOf(tiers, abs(held.value));
    const before = sub(add(margin.available, own), held.value);
    cash = sub(sub(before, signed(share(order.cost, amount))), share(order.fees, amount));
  } else {
    const opens = sub(amount, closes);
    const cost = share(order.cost, opens);
    const posted = sub(div(cost, parseAmount(String(margin.leverageX)), 'ceil'), share(order.fees, opens));
    const kept =
      held.size === ZERO ? ZERO : div(mul(held.isolatedCash ?? ZERO, max(ZERO, sub(abs(held.size), closes))), abs(held.size), 'floor');
    cash = add(kept, sub(posted, signed(cost)));
  }
  const price = liquidationPriceOf({ tiers, size, cash, step: priceStep });
  if (price === null) return { known: false };
  return price === ZERO ? { known: false, none: true } : { known: true, value: price };
}
