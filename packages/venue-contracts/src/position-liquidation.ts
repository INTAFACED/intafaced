import { add, div, max, mul, sub, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';

export interface DeductedMarginTier {
  readonly maintenanceRate: Amount;
  readonly maintenanceDeduction: Amount;
}

export function maintenanceMarginOf(tiers: readonly DeductedMarginTier[], notional: Amount): Amount {
  return tiers.reduce((most, t) => max(most, sub(mul(notional, t.maintenanceRate, 'ceil'), t.maintenanceDeduction)), ZERO);
}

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
