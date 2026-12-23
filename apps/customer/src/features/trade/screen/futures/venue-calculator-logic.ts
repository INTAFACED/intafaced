import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePosition } from '../../venue-api';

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

export type HeldInCalc = Pick<VenuePosition, 'side' | 'size' | 'markPrice' | 'unrealisedPnl' | 'margin'>;

export interface VenueCalcInput {
  side: 'long' | 'short';
  size: string;
  entryPrice: string;
  exitPrice?: string;
  leverage: string;
  crossAvailable?: string;
  held?: HeldInCalc;
}

export interface VenueCalcResult {
  notional: string;
  initialMargin: string;
  tier: { index: number; maxLeverageBps: number; maintenanceRate: string } | null;
  maintenanceRate: string | null;
  maintenanceMargin: string | null;
  maintenanceAtMark: boolean;
  liquidationPrice: string | null;
  pnl: string | null;
  roePercent: string | null;
  estimatedFees: string | null;
  netPnl: string | null;
  leverageWarning: { kind: 'tier'; tier: number; maxLeverage: string } | { kind: 'market'; maxLeverage: string } | null;
}

export function countsWholeAccount({
  marginTiers,
  maintenanceMarginRate,
}: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate'>): boolean {
  const tiers = marginTiers?.known ? marginTiers.value : [];
  if (tiers.length === 0) return maintenanceMarginRate?.known === true;
  return tiers.length === 1 || tiers.some((tier) => tier.maintenanceDeduction !== undefined);
}

const publishedTiers = ({ marginTiers }: Pick<VenueMarket, 'marginTiers'>): DeductedMarginTier[] =>
  (marginTiers?.known ? marginTiers.value : []).flatMap((x) =>
    x.maintenanceDeduction === undefined
      ? []
      : [{ maintenanceRate: parseAmount(x.maintenanceRate), maintenanceDeduction: parseAmount(x.maintenanceDeduction) }],
  );

/** The margin tiers a whole position is measured by, or null when the venue publishes too little to know them. */
export function wholeTiersOf(market: Pick<VenueMarket, 'marginTiers' | 'maintenanceMarginRate'>): readonly DeductedMarginTier[] | null {
  if (!countsWholeAccount(market)) return null;
  const published = publishedTiers(market);
  if (published.length > 0) return published;
  const [only] = market.marginTiers?.known ? market.marginTiers.value : [];
  const rate = only?.maintenanceRate ?? (market.maintenanceMarginRate?.known ? market.maintenanceMarginRate.value : null);
  return rate === null ? null : [{ maintenanceRate: parseAmount(rate), maintenanceDeduction: 0n }];
}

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

  const tiers = market.marginTiers?.known && market.marginTiers.value.length > 0 ? market.marginTiers.value : null;
  let tier: VenueCalcResult['tier'] = null;
  let maintenanceRate: bigint | null = null;
  const tierAt = (value: bigint) => (tiers ?? []).reduce((at, x, i) => (value >= parseAmount(x.fromNotional) ? i : at), 0);
  if (tiers) {
    const idx = tierAt(notional);
    const chosen = tiers[idx]!;
    tier = { index: idx + 1, maxLeverageBps: chosen.maxLeverageBps, maintenanceRate: chosen.maintenanceRate };
    maintenanceRate = parseAmount(chosen.maintenanceRate);
  } else if (market.maintenanceMarginRate?.known) {
    maintenanceRate = parseAmount(market.maintenanceMarginRate.value);
  }

  let maintenanceMargin: bigint | null = null;
  let liquidationPrice: bigint | null = null;
  const published = publishedTiers(market);
  const oneRate = input.crossAvailable !== undefined && maintenanceRate !== null && (tiers?.length ?? 1) === 1;
  const deducted = published.length === 0 && oneRate ? [{ maintenanceRate: maintenanceRate!, maintenanceDeduction: 0n }] : published;
  const feeBps = market.takerFeeBps.known
    ? parseAmount(market.takerFeeBps.value) + (builderFeeBps !== null ? parseAmount(builderFeeBps) : 0n)
    : null;
  const long = input.side === 'long';
  const heldSize = input.held ? parseAmount(input.held.size) * (input.held.side === 'long' ? 1n : -1n) : 0n;
  const heldValue = input.held ? mulFloor(parseAmount(input.held.markPrice), heldSize) : 0n;
  const sizeAfter = (long ? size : -size) + heldSize;
  if (deducted.length > 0) {
    maintenanceMargin = maintenanceMarginOf(deducted, notional);
    const backing = input.crossAvailable === undefined ? initialMargin : parseAmount(input.crossAvailable);
    const fee = feeBps === null ? 0n : divCeil(mulCeil(notional, feeBps), BPS);
    const heldBacking = !input.held
      ? 0n
      : input.crossAvailable === undefined
        ? parseAmount(input.held.margin) + parseAmount(input.held.unrealisedPnl)
        : maintenanceMarginOf(deducted, heldValue < 0n ? -heldValue : heldValue);
    const cash = backing - fee + (long ? -notional : notional) + heldBacking - heldValue;
    const step = market.tickSize ? parseAmount(market.tickSize) : 1n;
    liquidationPrice = liquidationPriceOf({ tiers: deducted, size: sizeAfter, cash, step });
  } else if (maintenanceRate !== null) {
    maintenanceMargin = mulFloor(notional, maintenanceRate);
    if (input.held) {
      const entered = heldValue - parseAmount(input.held.unrealisedPnl);
      const cash = initialMargin + parseAmount(input.held.margin) - (long ? notional : -notional) - entered;
      const notionalAfter = notional + (entered < 0n ? -entered : entered);
      const rate = tiers ? parseAmount(tiers[tierAt(notionalAfter)]!.maintenanceRate) : maintenanceRate;
      const owed = mulCeil(notionalAfter, rate) - cash;
      const raw = sizeAfter === 0n ? 0n : sizeAfter > 0n ? divCeil(owed, sizeAfter) : divFloor(-owed, -sizeAfter);
      liquidationPrice = raw > 0n ? raw : 0n;
    } else {
      const diff = initialMargin - maintenanceMargin;
      const cushion = diff >= 0n ? divFloor(diff, size) : -divCeil(-diff, size);
      const rawLiq = long ? entry - cushion : entry + cushion;
      liquidationPrice = rawLiq > 0n ? rawLiq : 0n;
    }
  }

  let leverageWarning: VenueCalcResult['leverageWarning'] = null;
  if (tier && leverage > parseAmount(String(tier.maxLeverageBps / 10_000))) {
    leverageWarning = { kind: 'tier', tier: tier.index, maxLeverage: String(tier.maxLeverageBps / 10_000) };
  } else if (market.maxLeverageBps !== null && leverage > parseAmount(String(market.maxLeverageBps / 10_000))) {
    leverageWarning = { kind: 'market', maxLeverage: String(market.maxLeverageBps / 10_000) };
  }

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
