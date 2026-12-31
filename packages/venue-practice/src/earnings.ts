import { add, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill, UserVenueFundingPayment } from '@intafaced/venue-contracts';

import { coinOf } from './coins.js';
import type { KeptCopy } from './copy.js';

interface Holding {
  size: Amount;
  worth: Amount;
}

/** Leave any rounding remainder on the holding until its final sale. */
function release(holding: Holding, size: Amount): Amount {
  if (size <= ZERO || size > holding.size) throw new Error('Unknown opening cost');
  const basis = (holding.worth * size) / holding.size;
  holding.worth = sub(holding.worth, basis);
  holding.size = sub(holding.size, size);
  return basis;
}

/** Same currency, same half-open interval. Transfers are never earnings. An opening fill pays a fee too. */
export function bookedNet(
  fills: readonly (Pick<
    UserVenueFill,
    'fillId' | 'symbol' | 'filledAt' | 'settledPnl' | 'realisedPnl' | 'settlementAdjustment' | 'feeAsset' | 'venueFee' | 'builderFee'
  > &
    Partial<Pick<UserVenueFill, 'side' | 'amount' | 'price'>>)[],
  funding: readonly Pick<UserVenueFundingPayment, 'paymentId' | 'periodAt' | 'asset' | 'amount'>[],
  {
    quoteOf,
    asset,
    from,
    until,
    copy,
  }: { quoteOf: ReadonlyMap<string, string>; asset: string; from: Date; until: Date; copy?: KeptCopy | undefined },
): Amount {
  const seen = new Set<string>();
  let net = ZERO;
  const coins = new Map(copy?.openingCoins?.map((c) => [c.coin, { size: c.size, worth: c.worth }]));
  const opening = new Map(copy?.openingPositions?.map((p) => [p.symbol, { side: p.side, size: p.size, worth: p.result }]));
  // Cost follows the holding across weekly boundaries, including a copy's opening inventory.

  for (const fill of fills) {
    if (fill.filledAt >= until) continue;
    if (!quoteOf.has(fill.symbol) || seen.has(fill.fillId)) throw new Error('Incomplete fill history');
    seen.add(fill.fillId);
    if (quoteOf.get(fill.symbol) !== asset) continue;
    const coin = coinOf(fill.symbol);
    if (coin) {
      const { price, amount, side, venueFee, builderFee } = fill;
      if (!price || !amount || !side || amount <= ZERO || price <= ZERO) throw new Error('Incomplete coin trade');
      if (fill.feeAsset !== (side === 'buy' ? coin : asset) && venueFee !== ZERO) throw new Error('Unknown coin fee');
      const held = coins.get(coin) ?? { size: ZERO, worth: ZERO };
      const value = mul(price, amount);
      if (side === 'buy') {
        const fee = mul(price, venueFee);
        held.size = add(held.size, sub(amount, venueFee));
        held.worth = add(held.worth, sub(value, fee));
        coins.set(coin, held);
        if (fill.filledAt >= from) net = sub(net, add(fee, builderFee));
      } else {
        if (copy?.coins && !copy.openingCoins) throw new Error('Unknown opening cost');
        const basis = release(held, amount);
        if (fill.filledAt >= from) net = add(net, sub(sub(value, basis), add(venueFee, builderFee)));
      }
      continue;
    }
    let inherited = ZERO;
    const position = opening.get(fill.symbol);
    if (position && position.size > ZERO) {
      if (!fill.side || !fill.amount) throw new Error('Incomplete position history');
      if ((position.side === 'long') === (fill.side === 'buy')) position.size = add(position.size, fill.amount);
      else inherited = release(position, fill.amount < position.size ? fill.amount : position.size);
    }
    if (fill.filledAt < from) continue;
    if (copy?.positions && !copy.openingPositions && fill.realisedPnl !== null) throw new Error('Unknown opening result');
    if (fill.feeAsset !== asset && (fill.venueFee !== ZERO || fill.builderFee !== ZERO)) throw new Error('Fee in a different asset');
    const booked = add(fill.settledPnl ?? fill.realisedPnl ?? ZERO, fill.settlementAdjustment ?? ZERO);
    net = add(net, sub(sub(booked, inherited), add(fill.venueFee, fill.builderFee)));
  }
  const paid = new Set<string>();
  for (const p of funding) {
    if (p.periodAt < from || p.periodAt >= until || p.asset !== asset) continue;
    if (paid.has(p.paymentId)) throw new Error('Duplicate funding payment');
    paid.add(p.paymentId);
    net = add(net, p.amount);
  }
  return net;
}
