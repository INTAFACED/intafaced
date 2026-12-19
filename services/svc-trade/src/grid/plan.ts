import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { div, formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';
import { GridError } from './errors.js';
import { GRID_COUNT_FLOOR } from './policy.js';

export interface GridMarketFacts {
  readonly tickSize: Amount;
  readonly priceSignificantFigures?: number | null;
  readonly lotSize: Amount;
  readonly minQty: Amount;
  readonly minNotional: Amount;
  readonly maxQty: Amount | null;
}

export interface GridLevelPlan {
  readonly index: number;
  readonly price: Amount;
  readonly qty: Amount;
  readonly hold: Amount;
}

export interface GridPlan {
  readonly slice: Amount;
  readonly levels: readonly GridLevelPlan[];
}

export function floorTo(value: Amount, step: Amount): Amount {
  if (step <= 0n) return value;
  return (value / step) * step;
}

function priceAt(raw: Amount, { tickSize, priceSignificantFigures }: GridMarketFacts): Amount {
  const onTick = floorTo(raw, tickSize);
  return priceSignificantFigures ? parseAmount(onVenuePriceRule(formatAmount(onTick), formatAmount(tickSize), 'down')) : onTick;
}

export function planGrid(input: {
  readonly lower: Amount;
  readonly upper: Amount;
  readonly count: number;
  readonly investment: Amount;
  readonly market: GridMarketFacts;
}): GridPlan {
  const { lower, upper, count, investment, market } = input;
  if (!(lower < upper)) {
    throw new GridError('Lower price must be below upper price', 'trade.grid_bounds_inverted');
  }
  if (!Number.isInteger(count) || count < GRID_COUNT_FLOOR) {
    throw new GridError(`Grids must be at least ${GRID_COUNT_FLOOR}`, 'trade.bots_grid_count_out_of_range');
  }
  const steps = BigInt(count - 1);
  const slice = investment / BigInt(count);
  const levels: GridLevelPlan[] = [];
  let previous: Amount | null = null;
  for (let i = 0; i < count; i += 1) {
    const raw = i === count - 1 ? upper : lower + ((upper - lower) * BigInt(i)) / steps;
    const price = priceAt(raw, market);
    if (price <= 0n || (previous !== null && price <= previous)) {
      throw new GridError('Grids are closer together than the market tick allows', 'trade.grid_spacing_below_tick', {
        level: String(i),
      });
    }
    previous = price;
    let qty = floorTo(div(slice, price, 'floor'), market.lotSize);
    if (market.maxQty !== null && qty > market.maxQty) qty = floorTo(market.maxQty, market.lotSize);
    const hold = mul(price, qty, 'ceil');
    if (qty <= 0n || qty < market.minQty || hold < market.minNotional || hold > slice) {
      throw new GridError('Investment per grid is below the market minimum order', 'trade.grid_level_below_minimum', {
        level: String(i),
      });
    }
    levels.push({ index: i, price, qty, hold });
  }
  return { slice, levels };
}

export function levelsBelowMark(levels: readonly GridLevelPlan[], mark: Amount): readonly GridLevelPlan[] {
  return levels.filter((level) => level.price < mark);
}

export function markInRange(lower: Amount, upper: Amount, mark: Amount): boolean {
  return mark >= lower && mark <= upper;
}
