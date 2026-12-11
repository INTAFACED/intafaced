import { add, div, max, mul, sub, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';

/**
 * THE MARK PRICE A VENUE LIQUIDATES A PERP POSITION AT, worked out from its published margin tiers, for a venue that takes
 * its maintenance requirement on the position's value at that price (its tiers carry `maintenanceDeduction`). Shared by
 * the Hyperliquid adapter's order preview and the desk's calculator, so the two never disagree. Pure: scaled bigints.
 */

export interface DeductedMarginTier {
  readonly maintenanceRate: Amount;
  readonly maintenanceDeduction: Amount;
}

/**
 * What the venue requires to keep a position worth `notional` open: `notional * rate - deduction` at its tier. The
 * deductions make that continuous and the rates rise, so the tier that asks the most is the position's own.
 */
export function maintenanceMarginOf(tiers: readonly DeductedMarginTier[], notional: Amount): Amount {
  return tiers.reduce((most, t) => max(most, sub(mul(notional, t.maintenanceRate, 'ceil'), t.maintenanceDeduction)), ZERO);
}

/**
 * The price at which a position's equity (`cash` plus its value there) falls to its maintenance requirement. `size` is
 * signed: above zero long, below zero short; `cash` is all that backs it apart from its own value (a long's is usually
 * below zero). Rounded to `step` toward the position, so it is never shown further off than it is. Zero for a long no fall
 * can liquidate; `null` with no position or no tier.
 */
export function liquidationPriceOf({
  tiers,
  size,
  cash,
  step,
}: {
  readonly tiers: readonly DeductedMarginTier[];
  readonly size: Amount;
  readonly cash: Amount;
  readonly step: Amount;
}): Amount | null {
  if (size === ZERO || tiers.length === 0) return null;
  const long = size > ZERO;
  const held = long ? size : -size;
  const prices = tiers.map((t) => {
    const left = add(cash, t.maintenanceDeduction);
    return long
      ? div(-left, mul(held, sub(SCALE, t.maintenanceRate)), 'ceil')
      : div(left, mul(held, add(SCALE, t.maintenanceRate)), 'floor');
  });
  const firstMet = prices.reduce((a, b) => (long === a > b ? a : b));
  if (firstMet <= ZERO) return ZERO;
  return (long ? (firstMet + step - 1n) / step : firstMet / step) * step;
}
