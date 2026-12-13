import { MoneyError, mulBps, sub, type Amount } from '@intafaced/ledger-client';
import {
  discountedFeeBps,
  FeeScheduleError,
  publishedProductBps,
  requirePublishedFeeSchedule,
  type FeeProduct,
  type FeeSelector,
  type OwnerFeeSchedule,
} from './fee-schedule.js';

export function fillReceivablesSurviveFees(input: {
  readonly takerPaysAmount: Amount;
  readonly makerPaysAmount: Amount;
  readonly makerFeeBps: number;
  readonly takerFeeBps: number;
}): boolean {
  const takerFee = mulBps(input.makerPaysAmount, input.takerFeeBps);
  const makerFee = mulBps(input.takerPaysAmount, input.makerFeeBps);
  const takerReceives = sub(input.makerPaysAmount, takerFee);
  const makerReceives = sub(input.takerPaysAmount, makerFee);
  return takerReceives > 0n && makerReceives > 0n;
}

function effectiveFeeBps(publishedBps: number, discountBps: number): number {
  if (!Number.isInteger(publishedBps) || publishedBps < 0 || publishedBps >= 10_000) {
    throw new MoneyError(`published fee must be 0..9999 bps, got ${publishedBps}`);
  }
  if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps >= 10_000) {
    throw new MoneyError(`fee discount must be 0..9999 bps, got ${discountBps}`);
  }

  return discountedFeeBps(publishedBps, discountBps);
}

export interface FillFeeRates {
  readonly makerFeeBps: number;
  readonly takerFeeBps: number;
}

export function ratesForFill(
  schedule: OwnerFeeSchedule,
  makerDiscountBps: number,
  takerDiscountBps: number,
  product: FeeProduct = 'spot',
  selector?: FeeSelector,
): FillFeeRates {
  requirePublishedFeeSchedule(schedule);
  const rates = publishedProductBps(schedule, product, selector);
  if (!rates) {
    throw new FeeScheduleError(`${product} fee schedule is unpublished`, 'trade.fee_product_unpublished');
  }
  return {
    makerFeeBps: effectiveFeeBps(rates.makerBps, makerDiscountBps),
    takerFeeBps: effectiveFeeBps(rates.takerBps, takerDiscountBps),
  };
}

export function fillPayAmounts(input: { readonly takerSide: 'buy' | 'sell'; readonly qty: Amount; readonly quoteAmount: Amount }): {
  takerPaysAmount: Amount;
  makerPaysAmount: Amount;
} {
  const takerBuys = input.takerSide === 'buy';
  return {
    takerPaysAmount: takerBuys ? input.quoteAmount : input.qty,
    makerPaysAmount: takerBuys ? input.qty : input.quoteAmount,
  };
}
