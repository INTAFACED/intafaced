import { SCALE, add, dec, ratio, str, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueBestPrices, VenueFill, VenueOrder } from '../venue-api';

const TWO = 2n * SCALE;

/** External: The market an order waits against: halfway between the venue's best bid and best ask, when it gives both. */
function midOf(prices: VenueBestPrices | undefined): Scaled | null {
  const bid = dec(prices?.bid);
  const ask = dec(prices?.ask);
  if (bid === null || ask === null) return null;
  return ratio(add(bid, ask), TWO);
}

/** External: How far an order's price sits from the market, as a signed fraction of it: below the market is negative. */
export function fromMarket(o: Pick<VenueOrder, 'price' | 'trigger'>, prices: VenueBestPrices | undefined): string | null {
  const mid = midOf(prices);
  const price = dec(o.trigger?.price ?? o.price);
  if (mid === null || price === null || mid === ZERO) return null;
  const share = ratio(sub(price, mid), mid);
  return share === null ? null : str(share);
}

/** External: How far the market has to move before a resting limit order trades: zero or more, never against the order. */
function toFill(o: Pick<VenueOrder, 'price' | 'trigger' | 'side'>, prices: VenueBestPrices | undefined): Scaled | null {
  if (o.trigger) return null;
  const gap = dec(fromMarket(o, prices));
  if (gap === null) return null;
  const away = o.side === 'buy' ? -gap : gap;
  return away < ZERO ? ZERO : away;
}

export type Waiting = {
  readonly count: number;
  readonly buys: number;
  readonly sells: number;
  readonly notional: string | null;
  readonly closest: { readonly symbol: string; readonly gap: string } | null;
  readonly unpriced: number;
  readonly bySymbol: readonly { readonly symbol: string; readonly count: number; readonly notional: string | null }[];
};

const notionalOf = (o: VenueOrder): Scaled | null => {
  const price = dec(o.trigger?.price ?? o.price);
  const left = dec(o.remaining);
  return price === null || left === null ? null : times(price, left);
};

const total = (values: readonly (Scaled | null)[]): string | null =>
  values.some((v) => v === null) ? null : str(values.reduce<Scaled>((sum, v) => add(sum, v ?? ZERO), ZERO));

/** External: What is resting on the venue: how many, which way, what it would trade at its own prices, and the one nearest the market. */
export function waitingOf(orders: readonly VenueOrder[], pricesOf: (symbol: string) => VenueBestPrices | undefined): Waiting {
  let closest: { symbol: string; gap: Scaled } | null = null;
  let unpriced = 0;
  for (const o of orders) {
    const gap = toFill(o, pricesOf(o.symbol));
    if (gap === null && !o.trigger) unpriced += 1;
    if (gap !== null && (closest === null || gap < closest.gap)) closest = { symbol: o.symbol, gap };
  }
  const symbols = [...new Set(orders.map((o) => o.symbol))];
  const bySymbol = symbols
    .map((symbol) => {
      const mine = orders.filter((o) => o.symbol === symbol);
      return { symbol, count: mine.length, notional: total(mine.map(notionalOf)) };
    })
    .sort((a, b) => {
      const x = dec(a.notional) ?? ZERO;
      const y = dec(b.notional) ?? ZERO;
      return x === y ? a.symbol.localeCompare(b.symbol) : x > y ? -1 : 1;
    });
  return {
    count: orders.length,
    buys: orders.filter((o) => o.side === 'buy').length,
    sells: orders.filter((o) => o.side === 'sell').length,
    notional: total(orders.map(notionalOf)),
    closest: closest && unpriced === 0 ? { symbol: closest.symbol, gap: str(closest.gap) } : null,
    unpriced,
    bySymbol,
  };
}

export type Filled = {
  readonly count: number;
  readonly volume: string | null;
  readonly fees: string | null;
  readonly feeAsset: string | null;
  readonly realised: string | null;
  readonly makerShare: string | null;
};

/** External: What traded in the fills read: how many and how much, the fees in one asset (none summed across two), the venue's realised result and the share made as maker. */
export function filledOf(fills: readonly VenueFill[]): Filled {
  const assets = new Set(fills.map((f) => f.feeAsset));
  const feeAsset = assets.size === 1 ? [...assets][0]! : null;
  const fees =
    feeAsset === null
      ? null
      : total(
          fills.map((f) => {
            const venue = dec(f.venueFee);
            const builder = dec(f.builderFee);
            return venue === null || builder === null ? null : add(venue, builder);
          }),
        );
  const realisedRows = fills.filter((f) => f.realisedPnl !== null);
  const makers = fills.filter((f) => f.role === 'maker').length;
  const share = fills.length === 0 ? null : ratio(BigInt(makers) * SCALE, BigInt(fills.length) * SCALE);
  return {
    count: fills.length,
    volume: total(
      fills.map((f) => {
        const price = dec(f.price);
        const amount = dec(f.amount);
        return price === null || amount === null ? null : times(price, amount);
      }),
    ),
    fees: fills.length === 0 ? null : fees,
    feeAsset,
    realised: realisedRows.length === 0 ? null : total(realisedRows.map((f) => dec(f.realisedPnl))),
    makerShare: share === null ? null : str(share),
  };
}
