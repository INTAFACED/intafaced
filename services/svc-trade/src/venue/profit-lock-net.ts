import { add, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill, UserVenueFundingPayment } from '@intafaced/venue-contracts';

/** Same currency, same half-open interval. Transfers are never earnings. An opening fill pays a fee too. */
export function bookedNet(
  fills: readonly Pick<
    UserVenueFill,
    'fillId' | 'symbol' | 'filledAt' | 'settledPnl' | 'realisedPnl' | 'settlementAdjustment' | 'feeAsset' | 'venueFee' | 'builderFee'
  >[],
  funding: readonly Pick<UserVenueFundingPayment, 'paymentId' | 'periodAt' | 'asset' | 'amount'>[],
  { quoteOf, asset, from, until }: { quoteOf: ReadonlyMap<string, string>; asset: string; from: Date; until: Date },
): Amount {
  const seen = new Set<string>();
  let net = ZERO;
  for (const fill of fills) {
    if (fill.filledAt < from || fill.filledAt >= until) continue;
    if (!quoteOf.has(fill.symbol) || seen.has(fill.fillId)) throw new Error('Incomplete fill history');
    seen.add(fill.fillId);
    if (quoteOf.get(fill.symbol) !== asset) continue;
    if (fill.feeAsset !== asset && (fill.venueFee !== ZERO || fill.builderFee !== ZERO)) throw new Error('Fee in a different asset');
    const booked = add(fill.settledPnl ?? fill.realisedPnl ?? ZERO, fill.settlementAdjustment ?? ZERO);
    net = add(net, sub(booked, add(fill.venueFee, fill.builderFee)));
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

/** Payday and profit lock require the same complete account and the same fee and funding treatment. */
export function settledNet(
  fills: { value: readonly UserVenueFill[]; asOf: Date; account?: string },
  funding: { value: readonly UserVenueFundingPayment[]; asOf: Date; account?: string; reportedAt?: Date | null } | undefined,
  range: Parameters<typeof bookedNet>[2],
) {
  if (
    !funding?.reportedAt ||
    !fills.account ||
    funding.account !== fills.account ||
    funding.reportedAt < range.until ||
    funding.asOf < range.until ||
    fills.asOf < range.until
  )
    throw new Error('The week is still being read');
  return { profit: bookedNet(fills.value, funding.value, range), asOf: funding.reportedAt < fills.asOf ? funding.reportedAt : fills.asOf };
}
