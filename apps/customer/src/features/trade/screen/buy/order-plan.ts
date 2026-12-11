import type { MarketRow } from '../../../../data';
import {
  ceilPlaces,
  ceilToStep,
  divDown,
  divUp,
  floorToStep,
  isMultipleOf,
  mulDown,
  mulUp,
  bpsRatio,
  dec,
  str,
  type Scaled,
} from './trade-math';

const PAY_ASSETS = ['USDT', 'USDC'] as const;
export type PayAsset = (typeof PAY_ASSETS)[number];
export const isPayAsset = (asset: string): asset is PayAsset => (PAY_ASSETS as readonly string[]).includes(asset);

export interface CoinOption {
  base: string;
  markets: Partial<Record<PayAsset, MarketRow>>;
}

const LEADING = ['BTC', 'ETH', 'IFC'];

export function coinOptions(markets: readonly MarketRow[]): CoinOption[] {
  const byBase = new Map<string, CoinOption>();
  for (const market of markets) {
    if (!market.orderable || isPayAsset(market.base) || !isPayAsset(market.quote)) continue;
    const option = byBase.get(market.base) ?? { base: market.base, markets: {} };
    option.markets[market.quote] = market;
    byBase.set(market.base, option);
  }
  const rank = (base: string) => {
    const at = LEADING.indexOf(base);
    return at >= 0 ? at : LEADING.length;
  };
  return [...byBase.values()].sort((a, b) => rank(a.base) - rank(b.base) || a.base.localeCompare(b.base));
}

export function payOptions(coin: CoinOption): PayAsset[] {
  return PAY_ASSETS.filter((asset) => coin.markets[asset]);
}

export function marketFor(coin: CoinOption, payer?: string | null): MarketRow | null {
  if (payer && isPayAsset(payer) && coin.markets[payer]) return coin.markets[payer]!;
  return payOptions(coin).map((asset) => coin.markets[asset]!)[0] ?? null;
}

export type Unit = 'quote' | 'base';

export type PlanProblem =
  | { kind: 'empty' }
  | { kind: 'noPrice' }
  | { kind: 'notOnLot'; step: string }
  | { kind: 'tooSmall'; min: string; asset: string };

export type OrderPlan = { ok: true; base: string; baseScaled: Scaled; notional: string | null } | { ok: false; problem: PlanProblem };

export interface PlanInput {
  unit: Unit;
  amount: string;
  price: string | null;
  lot: string;
  minAmount: string | null;
  minCost: string | null;
  baseAsset: string;
  quoteAsset: string;
}

const fail = (problem: PlanProblem): OrderPlan => ({ ok: false, problem });

export function planOrder(input: PlanInput): OrderPlan {
  const typed = dec(input.amount);
  if (typed === null || typed <= 0n) return fail({ kind: 'empty' });
  const lot = dec(input.lot);
  if (lot === null || lot <= 0n) return fail({ kind: 'noPrice' });
  const price = dec(input.price);
  const minAmount = dec(input.minAmount) ?? 0n;
  const minCost = dec(input.minCost) ?? 0n;
  const smallestBase = minAmount > lot ? minAmount : lot;

  let base: Scaled;
  if (input.unit === 'base') {
    if (!isMultipleOf(typed, lot)) return fail({ kind: 'notOnLot', step: input.lot });
    base = typed;
  } else {
    if (price === null || price <= 0n) return fail({ kind: 'noPrice' });
    const raw = divDown(typed, price);
    base = raw === null ? 0n : floorToStep(raw, lot);
  }

  if (input.unit === 'quote') {
    const minSpend =
      price === null
        ? minCost
        : (() => {
            const forValue = minCost > 0n ? divUp(minCost, price) : null;
            const coins = forValue !== null && ceilToStep(forValue, lot) > smallestBase ? ceilToStep(forValue, lot) : smallestBase;
            return ceilPlaces(mulUp(coins, price), 2);
          })();
    if (base <= 0n || base < minAmount || (price !== null && mulDown(base, price) < minCost))
      return fail({ kind: 'tooSmall', min: str(minSpend), asset: input.quoteAsset });
    return { ok: true, base: str(base), baseScaled: base, notional: price === null ? null : str(mulDown(base, price)) };
  }

  if (base < smallestBase) return fail({ kind: 'tooSmall', min: str(smallestBase), asset: input.baseAsset });
  if (price !== null && minCost > 0n && mulDown(base, price) < minCost) {
    const needed = divUp(minCost, price);
    return fail({ kind: 'tooSmall', min: str(needed === null ? smallestBase : ceilToStep(needed, lot)), asset: input.baseAsset });
  }
  return { ok: true, base: str(base), baseScaled: base, notional: price === null ? null : str(mulDown(base, price)) };
}

export interface MaxInput {
  side: 'buy' | 'sell';
  available: string | null;
  holdPrice: string | null;
  lot: string;
  feeBps: number | null;
  feeAsset: string | null;
  spendAsset: string;
}

export function maxBase(input: MaxInput): string | null {
  const available = dec(input.available);
  const lot = dec(input.lot);
  if (available === null || available <= 0n || lot === null || lot <= 0n || input.feeBps === null) return null;
  const feeRatio = bpsRatio(input.feeBps);
  const spendable = input.feeAsset === input.spendAsset ? divDown(available, bpsRatio(10_000) + feeRatio) : available;
  if (spendable === null) return null;
  if (input.side === 'sell') {
    const base = floorToStep(spendable, lot);
    return base > 0n ? str(base) : null;
  }
  const hold = dec(input.holdPrice);
  if (hold === null || hold <= 0n) return null;
  const raw = divDown(spendable, hold);
  const base = raw === null ? 0n : floorToStep(raw, lot);
  return base > 0n ? str(base) : null;
}

export function dollarsForBase(base: string, price: string | null, lot: string): string | null {
  const coins = dec(base);
  const unitPrice = dec(price);
  const step = dec(lot);
  if (coins === null || unitPrice === null || step === null || coins <= 0n || unitPrice <= 0n || step <= 0n) return null;
  const exact = mulUp(coins, unitPrice);
  const candidates = [ceilPlaces(exact, 2), (exact / CENT) * CENT];
  for (const dollars of candidates) {
    const raw = divDown(dollars, unitPrice);
    if (raw !== null && floorToStep(raw, step) === coins) return str(dollars);
  }
  return null;
}

const CENT = 10n ** 16n;

export function smallestOrder(input: {
  lot: string;
  minAmount: string | null;
  minCost: string | null;
  price: string | null;
}): string | null {
  const lot = dec(input.lot);
  if (lot === null || lot <= 0n) return null;
  let smallest = lot;
  const minAmount = dec(input.minAmount);
  if (minAmount !== null && minAmount > smallest) smallest = ceilToStep(minAmount, lot);
  const minCost = dec(input.minCost);
  const price = dec(input.price);
  if (minCost !== null && minCost > 0n && price !== null && price > 0n) {
    const needed = divUp(minCost, price);
    if (needed !== null && needed > smallest) smallest = ceilToStep(needed, lot);
  }
  return str(smallest);
}
