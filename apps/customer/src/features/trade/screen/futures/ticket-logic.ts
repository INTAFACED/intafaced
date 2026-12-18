import { compare, dec, fractionDigits, isPositive, ratio, str, sub, times, toFixedString, ZERO } from '../../../../data/decimal';
import type { FuturesListing, PositionPreview } from './api';
import { allInCost, maxSizeEstimate, percentOfSize } from './model';
import type { SizeUnit } from '@intafaced/contracts/desk-settings-preferences';

export type { SizeUnit };
export type Side = 'long' | 'short';

export interface FormKey {
  symbol: string;
  side: Side;
  size: string;
  leverage: string;
  collateralClass?: string;
  type?: 'market' | 'limit';
  limitPrice?: string;
  priceCorrection?: 'adjust';
}

export const sameForm = (a: FormKey, b: FormKey): boolean =>
  a.symbol === b.symbol &&
  a.side === b.side &&
  a.size === b.size &&
  a.leverage === b.leverage &&
  (a.collateralClass ?? 'cash') === (b.collateralClass ?? 'cash') &&
  (a.type ?? 'market') === (b.type ?? 'market') &&
  a.limitPrice === b.limitPrice &&
  a.priceCorrection === b.priceCorrection;

const MAX_ORDER_REFUSAL = 'trade.limit_max_order';

export function splitPreview(preview: PositionPreview | null): PositionPreview | null {
  if (!preview?.split || preview.split.parts < 2) return null;
  const rest = preview.refusals.filter((r) => r.code !== MAX_ORDER_REFUSAL);
  if (rest.length !== preview.refusals.length - 1) return null;
  return { ...preview, orderable: rest.length === 0, refusals: rest };
}

export function contractsAllowed(market: Pick<FuturesListing, 'linear' | 'contractSize'>): boolean {
  return market.linear === true && isPositive(market.contractSize);
}

function contractsToBase(contracts: string, market: Pick<FuturesListing, 'linear' | 'contractSize'>): string | null {
  if (!contractsAllowed(market)) return null;
  const n = dec(contracts);
  const unit = dec(market.contractSize);
  if (n === null || unit === null) return null;
  return str(times(n, unit));
}

export function sizeInBase(raw: string, unit: SizeUnit, market: Pick<FuturesListing, 'linear' | 'contractSize'>): string | null {
  if (raw.trim() === '') return null;
  if (unit === 'contracts') return contractsToBase(raw, market);
  const n = dec(raw);
  return n === null ? null : str(n);
}

export function sizePlaces(market: Pick<FuturesListing, 'precision'>): number {
  return Math.min(18, fractionDigits(market.precision.amount) ?? 6);
}

export function percentSize(
  args: { free: string | null; leverage: string; mark: string | null; pct: number; unit: SizeUnit; places: number },
  market: Pick<FuturesListing, 'linear' | 'contractSize'>,
): string | null {
  const maxBase = maxSizeEstimate(args.free, args.leverage, args.mark);
  if (maxBase === null) return null;
  if (args.unit === 'base') return percentOfSize(maxBase, args.pct, args.places);
  const max = dec(maxBase);
  const unit = dec(market.contractSize);
  if (!contractsAllowed(market) || max === null || unit === null) return null;
  const inContracts = ratio(max, unit);
  return inContracts === null ? null : percentOfSize(str(inContracts), args.pct, args.places);
}

export function tierToConfirm(preview: PositionPreview): number | null {
  return preview.riskTier?.confirmRequired ? preview.riskTier.projected : null;
}

export const previewsEqual = (a: PositionPreview, b: PositionPreview): boolean => JSON.stringify(a) === JSON.stringify(b);

export function previewLiquidationDistance(preview: Pick<PositionPreview, 'markPrice' | 'liquidationPrice' | 'side'>): string | null {
  const mark = dec(preview.markPrice);
  const liq = dec(preview.liquidationPrice);
  if (mark === null || liq === null || mark <= ZERO) return null;
  const gap = preview.side === 'long' ? sub(mark, liq) : sub(liq, mark);
  const r = ratio(gap, mark);
  return r === null ? null : toFixedString(times(r, 100n * 10n ** 18n), 2);
}

function missingFigures(preview: PositionPreview): boolean {
  return (
    preview.markPrice === null ||
    preview.orderValue === null ||
    preview.initialMargin === null ||
    preview.estimatedFee === null ||
    preview.liquidationPrice === null ||
    preview.leverageCap === null
  );
}

const overCap = (leverage: string, cap: string | null): boolean => {
  const l = dec(leverage);
  const c = dec(cap);
  return l !== null && c !== null && compare(l, c) > 0;
};

export type ReviewBlock = 'planeOff' | 'signedOut' | 'markUnknown' | 'markStale' | 'noSize' | 'noLeverage' | null;

export function reviewBlock(a: {
  planeOff: boolean;
  signedOut: boolean;
  markKnown: boolean;
  markStale: boolean;
  size: string | null;
  leverage: string;
}): ReviewBlock {
  if (a.planeOff) return 'planeOff';
  if (a.signedOut) return 'signedOut';
  if (!a.markKnown) return 'markUnknown';
  if (a.markStale) return 'markStale';
  if (!isPositive(a.size)) return 'noSize';
  if (!isPositive(a.leverage)) return 'noLeverage';
  return null;
}

export type OpenBlock =
  | 'planeOff'
  | 'signedOut'
  | 'locked'
  | 'markUnknown'
  | 'markStale'
  | 'notReviewed'
  | 'notOrderable'
  | 'missingFigures'
  | 'overCap'
  | 'balanceUnknown'
  | 'insufficient'
  | null;

export function openBlock(a: {
  planeOff: boolean;
  signedOut: boolean;
  locked: boolean;
  markKnown: boolean;
  markStale: boolean;
  preview: PositionPreview | null;
  leverage: string;
  free: string | null;
}): OpenBlock {
  if (a.planeOff) return 'planeOff';
  if (a.signedOut) return 'signedOut';
  if (a.locked) return 'locked';
  if (!a.markKnown) return 'markUnknown';
  if (a.markStale) return 'markStale';
  if (a.preview === null) return 'notReviewed';
  if (!a.preview.orderable || a.preview.refusals.length > 0) return 'notOrderable';
  if (missingFigures(a.preview)) return 'missingFigures';
  if (overCap(a.leverage, a.preview.leverageCap)) return 'overCap';
  const cost = allInCost(a.preview, a.free);
  if (cost.insufficient === null) return 'balanceUnknown';
  if (cost.insufficient) return 'insufficient';
  return null;
}
