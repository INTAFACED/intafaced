import { liquidationPriceOf, maintenanceMarginOf } from '@intafaced/venue-contracts';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { VenueMarket } from '../../../features/trade/venue-api';

const ONE = parseAmount('1');
const BPS = parseAmount('10000');

function mulCeil(a: bigint, b: bigint): bigint {
  return (a * b + ONE - 1n) / ONE;
}

function mulFloor(a: bigint, b: bigint): bigint {
  return (a * b) / ONE;
}

function divCeil(a: bigint, b: bigint): bigint {
  return (a * ONE + b - 1n) / b;
}

function divFloor(a: bigint, b: bigint): bigint {
  return (a * ONE) / b;
}

export interface VenueCalcInput {
  side: 'long' | 'short';
  size: string;
  entryPrice: string;
  exitPrice?: string;
  leverage: string;
  /** Cross margin: what the account's cross positions can lose before the venue liquidates them; absent for isolated. */
  crossAvailable?: string;
}

export interface VenueCalcResult {
  notional: string;
  initialMargin: string;
  tier: { index: number; maxLeverageBps: number; maintenanceRate: string } | null;
  maintenanceRate: string | null;
  maintenanceMargin: string | null;
  /** True where the venue takes the maintenance requirement on the position's value at the mark, not at its entry. */
  maintenanceAtMark: boolean;
  liquidationPrice: string | null;
  pnl: string | null;
  roePercent: string | null;
  estimatedFees: string | null;
  netPnl: string | null;
  leverageWarning: { kind: 'tier'; tier: number; maxLeverage: string } | { kind: 'market'; maxLeverage: string } | null;
}

/**
 * Pure exact-bigint margin, liquidation price and P&L calculator for a venue perpetual (J-derivatives-02 #1), driven
 * solely by the venue's published market figures (`marginTiers`, `maintenanceMarginRate`, `maxLeverageBps`,
 * `takerFeeBps`) and our published builder fee (never invented rates). On a venue whose tiers carry a deduction the
 * liquidation price is the order review's own, the opening fee taken from what backs the position (`position-liquidation.ts`); on the others it matches
 * `TestVenueSimulator`'s isolated margin and liquidation formulas unit-for-unit.
 */
export function calculateVenueMargin(
  market: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate' | 'maxLeverageBps' | 'takerFeeBps'> &
    Partial<Pick<VenueMarket, 'tickSize'>>,
  input: VenueCalcInput,
  builderFeeBps: string | null,
): VenueCalcResult | null {
  let size: bigint;
  let entry: bigint;
  let leverage: bigint;
  let exit: bigint | null = null;
  try {
    size = parseAmount(input.size.trim());
    entry = parseAmount(input.entryPrice.trim());
    leverage = parseAmount(input.leverage.trim());
    if (input.exitPrice && input.exitPrice.trim() !== '') exit = parseAmount(input.exitPrice.trim());
  } catch {
    return null;
  }
  if (size <= 0n || entry <= 0n || leverage <= 0n || (exit !== null && exit <= 0n)) return null;

  const notional = mulFloor(entry, size);
  const marginPerUnit = divCeil(entry, leverage);
  const initialMargin = mulCeil(marginPerUnit, size);

  // Maintenance rate: from the venue's published tier table, else its single published maintenance rate, else unknown.
  const tiers = market.marginTiers?.known && market.marginTiers.value.length > 0 ? market.marginTiers.value : null;
  let tier: VenueCalcResult['tier'] = null;
  let maintenanceRate: bigint | null = null;
  if (tiers) {
    let idx = 0;
    for (let i = 0; i < tiers.length; i += 1) {
      if (notional >= parseAmount(tiers[i]!.fromNotional)) idx = i;
    }
    const chosen = tiers[idx]!;
    tier = { index: idx + 1, maxLeverageBps: chosen.maxLeverageBps, maintenanceRate: chosen.maintenanceRate };
    maintenanceRate = parseAmount(chosen.maintenanceRate);
  } else if (market.maintenanceMarginRate?.known) {
    maintenanceRate = parseAmount(market.maintenanceMarginRate.value);
  }

  let maintenanceMargin: bigint | null = null;
  let liquidationPrice: bigint | null = null;
  const deducted = (tiers ?? []).flatMap((x) =>
    x.maintenanceDeduction === undefined
      ? []
      : [{ maintenanceRate: parseAmount(x.maintenanceRate), maintenanceDeduction: parseAmount(x.maintenanceDeduction) }],
  );
  const feeBps = market.takerFeeBps.known
    ? parseAmount(market.takerFeeBps.value) + (builderFeeBps !== null ? parseAmount(builderFeeBps) : 0n)
    : null;
  if (deducted.length > 0) {
    maintenanceMargin = maintenanceMarginOf(deducted, notional);
    const backing = input.crossAvailable === undefined ? initialMargin : parseAmount(input.crossAvailable);
    const fee = feeBps === null ? 0n : divCeil(mulCeil(notional, feeBps), BPS);
    const cash = backing - fee + (input.side === 'long' ? -notional : notional);
    const step = market.tickSize ? parseAmount(market.tickSize) : 1n;
    liquidationPrice = liquidationPriceOf({ tiers: deducted, size: input.side === 'long' ? size : -size, cash, step });
  } else if (maintenanceRate !== null) {
    maintenanceMargin = mulFloor(notional, maintenanceRate);
    // Exact simulator formula: cushion = floor((margin - maintenance) / size), long = max(0, entry - cushion), short = entry + cushion.
    const diff = initialMargin - maintenanceMargin;
    const cushion = diff >= 0n ? divFloor(diff, size) : -divCeil(-diff, size);
    const rawLiq = input.side === 'long' ? entry - cushion : entry + cushion;
    liquidationPrice = rawLiq > 0n ? rawLiq : 0n;
  }

  // Leverage cap warning from the venue's published tier cap or market cap.
  let leverageWarning: VenueCalcResult['leverageWarning'] = null;
  if (tier && leverage > parseAmount(String(tier.maxLeverageBps / 10_000))) {
    leverageWarning = { kind: 'tier', tier: tier.index, maxLeverage: String(tier.maxLeverageBps / 10_000) };
  } else if (market.maxLeverageBps !== null && leverage > parseAmount(String(market.maxLeverageBps / 10_000))) {
    leverageWarning = { kind: 'market', maxLeverage: String(market.maxLeverageBps / 10_000) };
  }

  // P&L and ROE when exit price is entered.
  let pnl: bigint | null = null;
  let roePercent: bigint | null = null;
  let estimatedFees: bigint | null = null;
  let netPnl: bigint | null = null;
  if (exit !== null) {
    const priceDiff = input.side === 'long' ? exit - entry : entry - exit;
    pnl = (priceDiff * size) / ONE;
    if (initialMargin > 0n) {
      roePercent = (pnl * 100n * ONE) / initialMargin;
    }
    if (feeBps !== null) {
      const entryNotional = mulCeil(entry, size);
      const exitNotional = mulCeil(exit, size);
      const entryFee = divCeil(mulCeil(entryNotional, feeBps), BPS);
      const exitFee = divCeil(mulCeil(exitNotional, feeBps), BPS);
      estimatedFees = entryFee + exitFee;
      netPnl = pnl - estimatedFees;
    }
  }

  return {
    notional: formatAmount(notional),
    initialMargin: formatAmount(initialMargin),
    tier,
    maintenanceRate: maintenanceRate === null ? null : formatAmount(maintenanceRate),
    maintenanceMargin: maintenanceMargin === null ? null : formatAmount(maintenanceMargin),
    maintenanceAtMark: deducted.length > 0,
    liquidationPrice: liquidationPrice === null ? null : formatAmount(liquidationPrice),
    pnl: pnl === null ? null : formatAmount(pnl),
    roePercent: roePercent === null ? null : formatAmount(roePercent),
    estimatedFees: estimatedFees === null ? null : formatAmount(estimatedFees),
    netPnl: netPnl === null ? null : formatAmount(netPnl),
    leverageWarning,
  };
}
