import { fmtAmount, type MarketRow } from '../../../../data';
import { roundScaled } from '../../../../data/decimal';
import { planOrder, type OrderPlan, type PlanInput } from '../buy/order-plan';
import { ceilPlaces, dec, floorToStep, str } from '../buy/trade-math';

export interface Edge {
  from: string;
  to: string;
  market: MarketRow;
  side: 'buy' | 'sell';
}

export function edges(markets: readonly MarketRow[]): Edge[] {
  const list: Edge[] = [];
  for (const market of markets) {
    if (!market.orderable) continue;
    list.push({ from: market.quote, to: market.base, market, side: 'buy' });
    list.push({ from: market.base, to: market.quote, market, side: 'sell' });
  }
  return list;
}

const LEADING = ['USDT', 'USDC', 'BTC', 'ETH', 'IFC'];
const rank = (asset: string) => {
  const at = LEADING.indexOf(asset);
  return at >= 0 ? at : LEADING.length;
};
const byRank = (a: string, b: string) => rank(a) - rank(b) || a.localeCompare(b);

export function fromAssets(all: readonly Edge[]): string[] {
  return [...new Set(all.map((edge) => edge.from))].sort(byRank);
}

export function toAssets(all: readonly Edge[], from: string): string[] {
  return [...new Set(all.filter((edge) => edge.from === from).map((edge) => edge.to))].sort(byRank);
}

export function edgeFor(all: readonly Edge[], from: string, to: string): Edge | null {
  const matches = all.filter((edge) => edge.from === from && edge.to === to);
  matches.sort((a, b) => byRank(a.market.quote, b.market.quote));
  return matches[0] ?? null;
}

export function defaultPair(
  all: readonly Edge[],
  asked: { asset?: string | null; from?: string | null; to?: string | null },
): { from: string; to: string } | null {
  if (asked.from && asked.to && edgeFor(all, asked.from, asked.to)) return { from: asked.from, to: asked.to };
  if (asked.from && !asked.to) {
    const sell =
      all.find((edge) => edge.from === asked.from && (edge.to === 'USDT' || edge.to === 'USDC')) ??
      all.find((edge) => edge.from === asked.from);
    if (sell) return { from: sell.from, to: sell.to };
  }
  const wanted = asked.asset ?? null;
  if (wanted) {
    for (const pay of ['USDT', 'USDC']) if (edgeFor(all, pay, wanted)) return { from: pay, to: wanted };
    const sellable = all.find((edge) => edge.from === wanted);
    if (sellable) return { from: wanted, to: sellable.to };
  }
  const first = all.find((edge) => edge.from === 'USDT' && edge.to === 'BTC') ?? all.find((edge) => edge.from === 'USDT') ?? all[0];
  return first ? { from: first.from, to: first.to } : null;
}

export interface ConvertPlanInput {
  edge: Edge;
  amount: string;
  price: string | null;
  minAmount: string | null;
  minCost: string | null;
}

export type ConvertPlan = OrderPlan;

export function planConvert(input: ConvertPlanInput): ConvertPlan {
  const { edge } = input;
  const request: PlanInput = {
    unit: edge.side === 'buy' ? 'quote' : 'base',
    amount: input.amount,
    price: input.price,
    lot: edge.market.lotSize,
    minAmount: input.minAmount ?? edge.market.minAmount,
    minCost: input.minCost,
    baseAsset: edge.market.base,
    quoteAsset: edge.market.quote,
  };
  return planOrder(request);
}

export function refinedQty(input: { qty: string; spent: string; typed: string; lot: string }): string | null {
  const qty = dec(input.qty);
  const spent = dec(input.spent);
  const typed = dec(input.typed);
  const lot = dec(input.lot);
  if (qty === null || spent === null || typed === null || lot === null || spent <= 0n || spent >= typed) return null;
  const next = floorToStep((qty * typed) / spent, lot);
  return next > qty ? str(next) : null;
}

export function steppedDownQty(input: { qty: string; spent: string; cap: string; lot: string }): string | null {
  const qty = dec(input.qty);
  const spent = dec(input.spent);
  const cap = dec(input.cap);
  const lot = dec(input.lot);
  if (qty === null || spent === null || cap === null || lot === null || spent <= 0n || lot <= 0n || spent <= cap) return null;
  let next = floorToStep((qty * cap) / spent, lot);
  if (next >= qty) next = qty - lot;
  return next > 0n ? str(next) : null;
}

export function spendCap(typed: string, available: string | null): string | null {
  const t = dec(typed);
  if (t === null) return null;
  const a = dec(available);
  return str(a !== null && a < t ? a : t);
}

export function reviewAmount(value: string, places: number, rounding: 'pay' | 'get'): string {
  const exact = dec(value);
  if (exact === null) return value;
  const shown = rounding === 'pay' ? ceilPlaces(exact, places) : roundScaled(exact, places, 'down');
  return fmtAmount(str(shown), { places });
}
