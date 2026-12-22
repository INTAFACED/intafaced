import { add, div, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { DeductedMarginTier, UserVenueMarginTier } from '@intafaced/venue-contracts';

export const BPS_PER_X = 10_000;
const PRICE_DECIMALS = 6;
const PRICE_FIGURES = 5;
/** External: Hyperliquid opens a coin at 20x cross, or at the most it offers (its `activeAssetData`, read 22 Dec 2026). */
const FIRST_LEVERAGE = 20;
const RATE_STEP = parseAmount('0.00000001');

export type PracticeTier = UserVenueMarginTier & DeductedMarginTier;

export interface PracticeMarket {
  readonly coin: string;
  readonly symbol: string;
  readonly dex: string | null;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly tiers: readonly PracticeTier[];
  readonly tick: Amount;
  readonly lot: Amount;
}

export interface ListedCoin {
  readonly coin: string;
  readonly dex: string | null;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly onlyIsolated: boolean;
  readonly marginTiers: readonly { readonly from: string; readonly maxLeverage: number }[];
}

export const symbolOf = (coin: string): string => `${coin}-PERP`;

const unit = (decimals: number): Amount => parseAmount(decimals <= 0 ? '1' : `0.${'0'.repeat(decimals - 1)}1`);

/** External: each step's maintenance rate is half its initial rate, and the deduction joins the steps (Hyperliquid's margin-tiers page, read 22 Dec 2026). */
function tiersOf(steps: ListedCoin['marginTiers'], maxLeverage: number): readonly PracticeTier[] {
  let rate = ZERO;
  let deduction = ZERO;
  const listed = steps.length > 0 ? steps : [{ from: '0', maxLeverage }];
  return listed.map((step) => {
    const from = parseAmount(step.from);
    const half = div(parseAmount('1'), parseAmount(String(2 * step.maxLeverage)), 'ceil');
    const next = ((half + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    deduction = add(deduction, mul(from, sub(next, rate), 'floor'));
    rate = next;
    return { fromNotional: from, maxLeverageBps: step.maxLeverage * BPS_PER_X, maintenanceRate: rate, maintenanceDeduction: deduction };
  });
}

export function practiceMarket(listed: ListedCoin): PracticeMarket {
  return {
    coin: listed.coin,
    symbol: symbolOf(listed.coin),
    dex: listed.dex,
    szDecimals: listed.szDecimals,
    maxLeverage: listed.maxLeverage,
    onlyIsolated: listed.onlyIsolated,
    tiers: tiersOf(listed.marginTiers, listed.maxLeverage),
    tick: unit(PRICE_DECIMALS - listed.szDecimals),
    lot: unit(listed.szDecimals),
  };
}

export const PRICE_SIGNIFICANT_FIGURES = PRICE_FIGURES;

export function firstSetting(m: PracticeMarket): { x: number; mode: 'cross' | 'isolated' } {
  return { x: Math.min(FIRST_LEVERAGE, m.maxLeverage), mode: m.onlyIsolated ? 'isolated' : 'cross' };
}
