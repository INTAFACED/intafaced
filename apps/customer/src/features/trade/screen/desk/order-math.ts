import { div, mul } from '@intafaced/money-math';
import { baseQuantityForValue, exactValue, portionInLots } from '../../trade-api';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { SpotTicketOrderType } from '@intafaced/contracts/spot-order-types';
import type { DeskMarket } from './market';

export type Side = 'buy' | 'sell';
export type OrderType = SpotTicketOrderType;

export const isStopTab = (type: OrderType): boolean => type === 'stop_limit' || type === 'stop_market';

export const hasExits = (type: OrderType): boolean => type === 'oco' || type === 'bracket';

export const isPriced = (type: OrderType): boolean => type !== 'market' && type !== 'bracket' && type !== 'stop_market';

const usesTypedPrice = (type: OrderType, price: string): boolean => isPriced(type) || (type === 'bracket' && positive(price) !== null);

export const serviceType = (type: OrderType, price: string): 'market' | 'limit' | 'stop_limit' | 'stop' =>
  type === 'oco' || type === 'oto'
    ? 'limit'
    : type === 'bracket'
      ? positive(price) === null
        ? 'market'
        : 'limit'
      : type === 'stop_market'
        ? 'stop'
        : type;

export const exitSideOff = (side: Side, type: OrderType): boolean => (type === 'bracket' || type === 'oto') && side === 'sell';

export const isBuyOco = (side: Side, type: OrderType): boolean => type === 'oco' && side === 'buy';

export interface Reference {
  bestBid: string | null;
  bestAsk: string | null;
}

export type Problem =
  | { kind: 'amountEmpty' }
  | { kind: 'priceEmpty' }
  | { kind: 'stopEmpty' }
  | { kind: 'stopTick'; tick: string }
  | { kind: 'takeProfitEmpty' }
  | { kind: 'stopLossEmpty' }
  | { kind: 'takeProfitTick'; tick: string }
  | { kind: 'stopLossTick'; tick: string }
  | { kind: 'stopLimitEmpty' }
  | { kind: 'stopLimitTick'; tick: string }
  | { kind: 'stopLimitBelowTrigger' }
  | { kind: 'exitOrder' }
  | { kind: 'exitOrderBuy' }
  | { kind: 'entryBetween' }
  | { kind: 'closeEmpty' }
  | { kind: 'closeTick'; tick: string }
  | { kind: 'closeAbove' }
  | { kind: 'amountLot'; lot: string }
  | { kind: 'amountMin'; min: string }
  | { kind: 'priceTick'; tick: string }
  | { kind: 'valueMin'; min: string }
  | { kind: 'noPrice' }
  | { kind: 'openingWindow' }
  | { kind: 'zone' }
  | { kind: 'zoneUnset' }
  | { kind: 'zoneCap'; cap: string };

export type Exit = { takeProfit: string; stopLoss: string; stopLossLimit?: string };
export type Checked =
  { ok: true; amount: string; price: string | null; stopPrice?: string; exit?: Exit; close?: string } | { ok: false; problem: Problem };

type FormInput = {
  side: Side;
  type: OrderType;
  price: string;
  amount: string;
  stopPrice?: string;
  stopLimit?: string;
  takeProfit?: string;
  tif?: string;
};

export function scaled(value: string | null | undefined): bigint | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  try {
    return parseAmount(value.trim());
  } catch {
    return null;
  }
}

const positive = (value: string | null | undefined): bigint | null => {
  const parsed = scaled(value);
  return parsed !== null && parsed > 0n ? parsed : null;
};

export function referencePrice(side: Side, ref: Reference | null): string | null {
  if (!ref) return null;
  return side === 'buy' ? ref.bestAsk : ref.bestBid;
}

export function bboPrice(side: Side, ref: Reference | null): string | null {
  if (!ref) return null;
  return side === 'buy' ? ref.bestBid : ref.bestAsk;
}

export function orderValue(input: FormInput, ref: Reference | null): { value: string; estimated: boolean } | null {
  const amount = positive(input.amount);
  if (amount === null) return null;
  if (isBuyOco(input.side, input.type)) {
    const limit = positive(input.stopLimit);
    return limit === null ? null : { value: exactValue(formatAmount(limit), formatAmount(amount)), estimated: false };
  }
  const typed = usesTypedPrice(input.type, input.price);
  const price = positive(typed ? input.price : input.type === 'stop_market' ? input.stopPrice : referencePrice(input.side, ref));
  if (price === null) return null;
  return { value: exactValue(formatAmount(price), formatAmount(amount)), estimated: !typed };
}

export function checkOrder(
  input: FormInput,
  market: Pick<DeskMarket, 'tickSize' | 'lotSize' | 'minAmount' | 'minCost' | 'openingWindowEndsAt' | 'zone' | 'zoneOrderCap'>,
  ref: Reference | null,
  now: number = Date.now(),
): Checked {
  const amount = positive(input.amount);
  if (amount === null) return { ok: false, problem: { kind: 'amountEmpty' } };
  if (market.openingWindowEndsAt != null && now < market.openingWindowEndsAt && input.type !== 'limit')
    return { ok: false, problem: { kind: 'openingWindow' } };
  const zoneCap = market.zone === 'higher_risk' ? positive(market.zoneOrderCap ?? null) : null;
  if (market.zone === 'higher_risk' && zoneCap === null) return { ok: false, problem: { kind: 'zoneUnset' } };
  if (market.zone === 'higher_risk' && input.type !== 'limit') return { ok: false, problem: { kind: 'zone' } };
  const lot = positive(market.lotSize);
  if (lot !== null && amount % lot !== 0n) return { ok: false, problem: { kind: 'amountLot', lot: market.lotSize } };
  const minAmount = positive(market.minAmount);
  if (minAmount !== null && amount < minAmount) return { ok: false, problem: { kind: 'amountMin', min: market.minAmount! } };

  const tick = positive(market.tickSize);
  const offGrid = (value: bigint) => tick !== null && value % tick !== 0n;
  let price: bigint | null = null;
  if (isPriced(input.type)) {
    price = positive(input.price);
    if (price === null) return { ok: false, problem: { kind: input.type === 'oco' ? 'takeProfitEmpty' : 'priceEmpty' } };
    if (offGrid(price))
      return {
        ok: false,
        problem: input.type === 'oco' ? { kind: 'takeProfitTick', tick: market.tickSize } : { kind: 'priceTick', tick: market.tickSize },
      };
  } else if (input.type === 'bracket' && input.price.trim() !== '') {
    price = positive(input.price);
    if (price === null) return { ok: false, problem: { kind: 'priceEmpty' } };
    if (offGrid(price)) return { ok: false, problem: { kind: 'priceTick', tick: market.tickSize } };
  } else if (input.type === 'bracket' && input.tif === 'GTC') {
    return { ok: false, problem: { kind: 'priceEmpty' } };
  }

  let stop: bigint | null = null;
  if (isStopTab(input.type)) {
    stop = positive(input.stopPrice);
    if (stop === null) return { ok: false, problem: { kind: 'stopEmpty' } };
    if (offGrid(stop)) return { ok: false, problem: { kind: 'stopTick', tick: market.tickSize } };
  }

  let exit: Exit | undefined;
  let heldAt: bigint | null = null;
  if (hasExits(input.type)) {
    const takeProfit = input.type === 'oco' ? price : positive(input.takeProfit);
    const stopLoss = positive(input.stopPrice);
    if (takeProfit === null) return { ok: false, problem: { kind: 'takeProfitEmpty' } };
    if (stopLoss === null) return { ok: false, problem: { kind: 'stopLossEmpty' } };
    if (offGrid(takeProfit)) return { ok: false, problem: { kind: 'takeProfitTick', tick: market.tickSize } };
    if (offGrid(stopLoss)) return { ok: false, problem: { kind: 'stopLossTick', tick: market.tickSize } };
    let stopLossLimit: bigint | null = null;
    if (isBuyOco(input.side, input.type)) {
      stopLossLimit = positive(input.stopLimit);
      if (stopLossLimit === null) return { ok: false, problem: { kind: 'stopLimitEmpty' } };
      if (offGrid(stopLossLimit)) return { ok: false, problem: { kind: 'stopLimitTick', tick: market.tickSize } };
      if (takeProfit >= stopLoss) return { ok: false, problem: { kind: 'exitOrderBuy' } };
      if (stopLossLimit < stopLoss) return { ok: false, problem: { kind: 'stopLimitBelowTrigger' } };
      heldAt = stopLossLimit;
    } else if (takeProfit <= stopLoss) return { ok: false, problem: { kind: 'exitOrder' } };
    if (input.type === 'bracket' && price !== null && (price <= stopLoss || price >= takeProfit))
      return { ok: false, problem: { kind: 'entryBetween' } };
    exit = {
      takeProfit: formatAmount(takeProfit),
      stopLoss: formatAmount(stopLoss),
      ...(stopLossLimit === null ? {} : { stopLossLimit: formatAmount(stopLossLimit) }),
    };
  }

  let close: bigint | null = null;
  if (input.type === 'oto') {
    close = positive(input.takeProfit);
    if (close === null) return { ok: false, problem: { kind: 'closeEmpty' } };
    if (offGrid(close)) return { ok: false, problem: { kind: 'closeTick', tick: market.tickSize } };
    if (price !== null && close <= price) return { ok: false, problem: { kind: 'closeAbove' } };
  }

  const judged = heldAt ?? price ?? (input.type === 'stop_market' ? stop : null) ?? positive(referencePrice(input.side, ref));
  if (judged === null) return { ok: false, problem: { kind: 'noPrice' } };
  const minCost = positive(market.minCost);
  if (minCost !== null && mul(judged, amount, 'floor') < minCost) return { ok: false, problem: { kind: 'valueMin', min: market.minCost! } };
  if (zoneCap !== null && mul(judged, amount, 'ceil') > zoneCap)
    return { ok: false, problem: { kind: 'zoneCap', cap: market.zoneOrderCap! } };

  return {
    ok: true,
    amount: formatAmount(amount),
    price: price === null ? null : formatAmount(price),
    ...(stop === null ? {} : { stopPrice: formatAmount(stop) }),
    ...(exit ? { exit } : {}),
    ...(close === null ? {} : { close: formatAmount(close) }),
  };
}

export function maxAmount(args: {
  side: Side;
  type: OrderType;
  price: string;
  available: string | null;
  market: Pick<DeskMarket, 'lotSize'>;
  protectionPrice?: string | null;
  stopLimit?: string;
}): string | null {
  const available = scaled(args.available);
  const lot = positive(args.market.lotSize);
  if (available === null || lot === null) return null;
  if (args.side === 'sell') return formatAmount((available / lot) * lot);
  if (args.type === 'stop_market') return null;
  const price = positive(
    isBuyOco(args.side, args.type) ? args.stopLimit : usesTypedPrice(args.type, args.price) ? args.price : (args.protectionPrice ?? null),
  );
  if (price === null) return null;
  const raw = div(available, price, 'floor');
  return formatAmount((raw / lot) * lot);
}

export function protectionNow(protection: string | null, seenAsk: string | null, currentAsk: string | null): string | null {
  const p = positive(protection);
  const seen = positive(seenAsk);
  const now = positive(currentAsk);
  if (p === null || seen === null || now === null) return null;
  return formatAmount(div(mul(p, now, 'ceil'), seen, 'ceil'));
}

export function probeAmount(market: Pick<DeskMarket, 'lotSize' | 'minAmount' | 'minCost'>, ask: string): string | null {
  const price = positive(ask);
  const lot = positive(market.lotSize);
  if (price === null || lot === null) return null;
  const minCost = positive(market.minCost) ?? 0n;
  let units = div(minCost, price, 'ceil');
  const minAmount = positive(market.minAmount) ?? 0n;
  if (units < minAmount) units = minAmount;
  units = ((units + lot - 1n) / lot) * lot;
  units += lot * 2n;
  return units > 0n ? formatAmount(units) : null;
}

export function portionOf(max: string | null, percent: 25 | 50 | 75 | 100, lotSize: string): string | null {
  if (max === null) return null;
  const value = portionInLots(max, BigInt(percent), lotSize);
  return value === null || scaled(value) === 0n ? null : value;
}

export function amountForValue(value: string, price: string, lotSize: string): string | null {
  try {
    return baseQuantityForValue(value, price, lotSize);
  } catch {
    return null;
  }
}

export function scaleStep(step: string, places: number): string {
  const parsed = scaled(step);
  if (parsed === null) return step;
  return formatAmount(parsed * 10n ** BigInt(places));
}

export function flattenSplit(free: string, lotSize: string): { sell: string; left: string | null } | null {
  const value = positive(free);
  const lot = positive(lotSize);
  if (value === null || lot === null) return null;
  const sold = (value / lot) * lot;
  return sold <= 0n ? null : { sell: formatAmount(sold), left: value > sold ? formatAmount(value - sold) : null };
}

export function floorToLot(amount: string, lotSize: string): string | null {
  const value = positive(amount);
  const lot = positive(lotSize);
  if (value === null || lot === null) return null;
  const floored = (value / lot) * lot;
  return floored <= 0n ? null : formatAmount(floored);
}

export function padDecimals(value: string, places: number): string {
  if (scaled(value) === null) return value;
  const [whole = '0', fraction = ''] = value.split('.');
  return fraction.length >= places ? value : `${whole}.${fraction.padEnd(places, '0')}`;
}
