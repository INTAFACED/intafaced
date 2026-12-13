import { type Amount, ZERO, div, mul, mulBps, proRata, sub, sum } from '@intafaced/ledger-client';
import { type StakeTier, stakeWeight } from './staking.js';

function weightAt(amount: Amount, multiplierBps: number): Amount {
  if (amount < ZERO) throw new RangeError('Stake amount must not be negative');
  if (!Number.isInteger(multiplierBps) || multiplierBps < 0) {
    throw new RangeError(`multiplierBps must be a non-negative integer, got ${multiplierBps}`);
  }
  return mulBps(amount, multiplierBps, 'floor');
}

export interface BuybackParams {
  readonly buybackBps: number;
  readonly burnSplitBps: number;
}

export const DEFAULT_BUYBACK_PARAMS: BuybackParams = {
  buybackBps: 5_000,
  burnSplitBps: 6_000,
};

function assertBps(bps: number, label: string): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new RangeError(`${label} must be an integer in [0, 10000], got ${bps}`);
}

export function buybackBudget(revenue: Amount, params: BuybackParams = DEFAULT_BUYBACK_PARAMS): Amount {
  assertBps(params.buybackBps, 'buybackBps');
  if (revenue < ZERO) throw new RangeError('Revenue must not be negative — a loss window buys nothing, it does not sell');
  return mulBps(revenue, params.buybackBps, 'floor');
}

export interface BookLevel {
  readonly price: Amount;
  readonly qty: Amount;
}

export function sizeIocBuyFromAsks(asks: ReadonlyArray<BookLevel>, quoteBudget: Amount): Amount {
  if (quoteBudget <= ZERO) return ZERO;
  let remaining = quoteBudget;
  let qty = ZERO;
  for (const level of asks) {
    if (level.price <= ZERO || level.qty <= ZERO) continue;
    const levelCost = mul(level.qty, level.price, 'floor');
    if (levelCost <= remaining) {
      qty += level.qty;
      remaining -= levelCost;
    } else {
      const take = div(remaining, level.price, 'floor');
      if (take <= ZERO) break;
      qty += take;
      remaining -= mul(take, level.price, 'floor');
      break;
    }
    if (remaining <= ZERO) break;
  }
  return qty;
}

export interface BuybackSplit {
  readonly toBurn: Amount;
  readonly toRewards: Amount;
}

export function splitBuyback(tokensBought: Amount, params: BuybackParams = DEFAULT_BUYBACK_PARAMS): BuybackSplit {
  assertBps(params.burnSplitBps, 'burnSplitBps');
  if (tokensBought < ZERO) throw new RangeError('Tokens bought must not be negative');

  const toBurn = mulBps(tokensBought, params.burnSplitBps, 'floor');
  return { toBurn, toRewards: sub(tokensBought, toBurn) };
}

export interface StakeSnapshot {
  readonly userId: string;
  readonly amount: Amount;
  readonly tier: StakeTier;
  readonly multiplierBps?: number;
}

export interface YieldShare {
  readonly userId: string;
  readonly share: Amount;
}

export function distributeYield(totalYield: Amount, stakes: ReadonlyArray<StakeSnapshot>): YieldShare[] {
  if (totalYield < ZERO) throw new RangeError('Yield must not be negative — a loss is not distributed to stakers');
  if (stakes.length === 0) return [];

  const weights = stakes.map((stake) =>
    stake.multiplierBps === undefined ? stakeWeight(stake.amount, stake.tier) : weightAt(stake.amount, stake.multiplierBps),
  );
  if (sum(weights) <= ZERO) return [];

  const shares = proRata(totalYield, weights);
  return stakes.map((stake, i) => ({ userId: stake.userId, share: shares[i] ?? ZERO }));
}
