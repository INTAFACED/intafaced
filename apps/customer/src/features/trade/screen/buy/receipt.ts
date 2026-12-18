import type { Trade } from '@intafaced/exchange-contract/schemas';
import type { Order } from './deps';
import { feeUsd } from './cost';
import { dec, divDown, str } from './trade-math';

export interface Receipt {
  side: 'buy' | 'sell';
  status: 'filled' | 'partial' | 'none' | 'open';
  filled: string;
  amount: string;
  cost: string | null;
  quote: string;
  average: string | null;
  fee: { cost: string; currency: string; usd: string | null } | null;
  orderId: string;
}

function fillsOf(order: Pick<Order, 'id'>, fills: readonly Trade[] | null): Trade[] | null {
  const mine = (fills ?? []).filter((trade) => trade.order === order.id);
  return mine.length > 0 ? mine : null;
}

export function receiptFrom(order: Order, fills: readonly Trade[] | null = null): Receipt {
  const filled = dec(order.filled) ?? 0n;
  const total = dec(order.amount) ?? 0n;
  let mine = fillsOf(order, fills);
  if (mine) {
    let amount = 0n;
    for (const trade of mine) {
      const a = dec(trade.amount);
      if (a === null) amount = -1n;
      else if (amount >= 0n) amount += a;
    }
    if (amount !== filled) mine = null;
  }
  let cost: bigint | null = null;
  let fee: Omit<NonNullable<Receipt['fee']>, 'usd'> | null =
    order.fee && dec(order.fee.cost) !== null ? { cost: order.fee.cost, currency: order.fee.currency } : null;
  if (mine) {
    let sum = 0n;
    let known = true;
    for (const trade of mine) {
      const c = dec(trade.cost);
      if (c === null) known = false;
      else sum += c;
    }
    if (known) cost = sum;
    const charged = mine.filter((trade) => trade.fee && dec(trade.fee.cost) !== null);
    const currency = charged[0]?.fee?.currency;
    if (charged.length > 0 && charged.every((trade) => trade.fee?.currency === currency))
      fee = { cost: str(charged.reduce((total, trade) => total + (dec(trade.fee?.cost) ?? 0n), 0n)), currency: currency! };
  }
  const average = cost !== null && filled > 0n ? divDown(cost, filled) : null;
  const [baseAsset = '', quoteAsset = ''] = order.symbol.split('/');
  const status: Receipt['status'] = order.status === 'open' ? 'open' : filled === 0n ? 'none' : filled < total ? 'partial' : 'filled';
  return {
    side: order.side,
    status,
    filled: str(filled),
    amount: str(total),
    cost: cost === null ? null : str(cost),
    quote: quoteAsset,
    average: average === null ? null : str(average),
    fee:
      fee === null ? null : { ...fee, usd: feeUsd(fee.cost, fee.currency, baseAsset, quoteAsset, average === null ? null : str(average)) },
    orderId: order.id,
  };
}
