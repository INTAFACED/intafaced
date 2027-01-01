/** What a position's whole trade has made or lost so far, and what it makes when it leaves at a price. */
import { breakevenAt, fillChainFrom, fundingMatchesTrade, fundingUnclear } from '@intafaced/venue-contracts';
import { priceStepOf, type VenueFill, type VenueFundingPayment, type VenuePosition, type VenueUp } from '../../../features/trade/plain';
import { settledOf } from '../fill-result';
import { oursOn, type OurWay } from '../our-fee';
import { perObject } from '../store';
import { dollarFee, feeForNext, groupRows } from '../trades-of';
import { add, compare, dec, str, sub, ZERO } from './amounts';
import type { Facts } from './facts';
import { leaves } from './leaves';

export { leaves } from './leaves';

type Amount = bigint;

/** From its first fill until now. Fees and funding are what it paid: below zero it received. */
export interface SoFar {
  /** What closed already made, less every fee, with its funding. */
  readonly net: string;
  /** What closed already settled for before fees. */
  readonly realised: string;
  readonly fees: string;
  readonly funding: string;
  /** The part of those fees and that funding that belongs to what is still open. */
  readonly carried: string;
  /** A part was closed. Then what is left makes something else than the whole trade. */
  readonly parted: boolean;
  /** The position it was counted for: another size or entry is another trade. */
  readonly size: string;
  readonly entry: string;
  readonly from: number;
  /** The order that opened it carried our fee, so it was sent from here. One that came along with a copied account never carries it. */
  readonly ours?: true;
}

interface Deal {
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly venueFee: Amount;
  readonly builderFee: Amount;
  readonly feeAsset: string;
  readonly filledAt: Date;
  readonly positionBefore: Amount;
  readonly made: Amount | null;
}
interface Open {
  readonly from: number;
  realised: Amount;
  fees: Amount;
  funding: Amount;
  carried: Amount;
  parted: boolean;
  readonly ours: boolean;
}

const bare = (value: Amount): Amount => (value < ZERO ? -value : value);
/** A cost is never rounded down. What was received rounds down, as a cost below zero. */
export const up = (value: Amount, by: Amount): Amount => (value > ZERO ? (value + by - 1n) / by : value / by);

function dealOf(one: VenueFill): Deal | null {
  const [amount, venueFee, builderFee, positionBefore] = [one.amount, one.venueFee, one.builderFee, one.positionBefore].map(dec);
  if (amount == null || venueFee == null || builderFee == null || positionBefore == null) return null;
  return {
    side: one.side,
    amount,
    venueFee,
    builderFee,
    feeAsset: one.feeAsset,
    filledAt: new Date(one.filledAt),
    positionBefore,
    made: settledOf(one),
  };
}

/** The fills of one moment in the order the exchange took them, which what was held before each of them proves. */
function inOrder(held: Amount | null, moment: readonly (Deal | null)[]): Deal[] | null {
  const deals = moment.filter((one) => one !== null);
  if (deals.length < moment.length) return null;
  if (held !== null) return fillChainFrom(held, deals);
  const chains = [...new Set(deals.map((one) => one.positionBefore))].flatMap((start) => {
    const chain = fillChainFrom(start, deals);
    return chain ? [chain] : [];
  });
  return chains.length === 1 ? chains[0]! : null;
}

const fillsBySymbol = perObject((rows: readonly VenueFill[]) => groupRows(rows, (one) => one.symbol));
const paymentsBySymbol = perObject((rows: readonly VenueFundingPayment[]) => groupRows(rows, (one) => one.symbol));

interface WalkedSymbol {
  readonly open: Readonly<Open> | null;
  readonly held: Amount | null;
}
/** A fresh list of either kind changes the result. The same pair can serve every open position. */
const walkedByInputs = perObject((_fills: readonly VenueFill[]) =>
  perObject((_payments: readonly VenueFundingPayment[]) => new Map<string, WalkedSymbol>()),
);

function walkSymbol(symbol: string, fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): WalkedSymbol {
  const bySymbol = walkedByInputs(fills)(payments);
  const cached = bySymbol.get(symbol);
  if (cached) return cached;

  const fillMoments = new Map<number, (Deal | null)[]>();
  for (const one of fillsBySymbol(fills).get(symbol) ?? []) {
    const time = Date.parse(one.filledAt);
    const list = fillMoments.get(time);
    if (list) list.push(dealOf(one));
    else fillMoments.set(time, [dealOf(one)]);
  }
  const hourlyPaid = new Map<number, Amount>();
  const dailyRows: {
    readonly periodAtMs: number;
    readonly side: 'long' | 'short' | undefined;
    readonly samples: number;
    readonly paid: Amount;
  }[] = [];
  for (const one of paymentsBySymbol(payments).get(symbol) ?? []) {
    const amount = dec(one.amount);
    if (amount === null) {
      const invalid: WalkedSymbol = { open: null, held: null };
      bySymbol.set(symbol, invalid);
      return invalid;
    }
    const time = Date.parse(one.periodAt);
    if (one.samples !== undefined) {
      dailyRows.push({ periodAtMs: time, side: one.side, samples: one.samples, paid: -amount });
    } else {
      hourlyPaid.set(time, (hourlyPaid.get(time) ?? ZERO) - amount);
    }
  }
  // Pass 1 (fills only): find when the open trade began and the latest fill of any prior trade on this market.
  let openedAt: number | null = null;
  let heldCheck: Amount | null = null;
  // The latest fill of any other trade, by its side: one of the same side could have paid a day's sum with as many hours instead of the open one.
  const lastPrior = { long: Number.NEGATIVE_INFINITY, short: Number.NEGATIVE_INFINITY };
  const prior = (time: number, before: Amount) => {
    if (before >= ZERO) lastPrior.long = time;
    if (before <= ZERO) lastPrior.short = time;
  };
  for (const [time, deals] of [...fillMoments].sort(([a], [b]) => a - b)) {
    let chain = inOrder(heldCheck, deals);
    if (chain === null) {
      openedAt = null;
      prior(time, ZERO);
      chain = inOrder(null, deals);
      heldCheck = null;
    }
    for (const one of chain ?? []) {
      const before = one.positionBefore;
      const after = one.side === 'buy' ? add(before, one.amount) : sub(before, one.amount);
      const fee = add(one.venueFee, one.builderFee);
      heldCheck = after;
      if (!dollarFee(one, fee)) {
        openedAt = null;
        prior(time, ZERO);
        continue;
      }
      if (before === ZERO) {
        if (after === ZERO) {
          openedAt = null;
          prior(time, ZERO);
        } else {
          openedAt = time;
        }
      } else if (after !== ZERO && before > ZERO !== after > ZERO) {
        prior(time, before);
        openedAt = time;
      } else if (after === ZERO) {
        openedAt = null;
        prior(time, before);
      } else if (openedAt !== null && bare(after) <= bare(before) && one.made === null) {
        openedAt = null;
        prior(time, before);
      } else if (openedAt === null) {
        prior(time, before);
      }
    }
  }
  if (openedAt === null || heldCheck === null || heldCheck === ZERO) {
    const empty: WalkedSymbol = { open: null, held: heldCheck };
    bySymbol.set(symbol, empty);
    return empty;
  }

  // Pass 2: replay fills with hourly funding and strictly unambiguous daily-aggregated funding.
  const moments = new Map<number, { deals: (Deal | null)[]; hourly: Amount; daily: Amount }>();
  const at = (time: number) => {
    const known = moments.get(time) ?? { deals: [], hourly: ZERO, daily: ZERO };
    moments.set(time, known);
    return known;
  };
  for (const [time, deals] of fillMoments) at(time).deals = deals;
  for (const [time, paid] of hourlyPaid) at(time).hourly += paid;
  const openWindow = { side: heldCheck > ZERO ? ('long' as const) : ('short' as const), openedAt, closedAt: Number.POSITIVE_INFINITY };
  for (const row of dailyRows) {
    const { periodAtMs, side, samples, paid } = row;
    if (paid === ZERO) continue;
    const last = side === undefined ? Math.max(lastPrior.long, lastPrior.short) : lastPrior[side];
    // Where another trade had a fill that day or later, it may have paid some of it: it counts as one that was open all day.
    const others = last >= periodAtMs ? [{ openedAt: Number.NEGATIVE_INFINITY, closedAt: Number.POSITIVE_INFINITY }] : [];
    if (fundingUnclear({ periodAtMs, side, samples }, openWindow, others)) {
      // Some of that day's sum is this trade's and nobody can say how much, so nobody knows what it cost.
      const unclear: WalkedSymbol = { open: null, held: heldCheck };
      bySymbol.set(symbol, unclear);
      return unclear;
    }
    if (fundingMatchesTrade({ periodAtMs, side, samples }, openWindow, others)) at(Math.max(periodAtMs, openedAt)).daily += paid;
  }
  let open: Open | null = null;
  let held: Amount | null = null;
  for (const [time, { deals, hourly, daily }] of [...moments].sort(([a], [b]) => a - b)) {
    // The hourly payment belongs to the position held before a simultaneous fill, as in walked().
    if (open) {
      open.funding += hourly;
      open.carried += hourly;
    }
    if (deals.length > 0) {
      let chain = inOrder(held, deals);
      if (chain === null) {
        // Something is missing in between: what was open is no longer known. A later beginning still is.
        open = null;
        chain = inOrder(null, deals);
        held = null;
      }
      for (const one of chain ?? []) {
        const before = one.positionBefore;
        const after = one.side === 'buy' ? add(before, one.amount) : sub(before, one.amount);
        const fee = add(one.venueFee, one.builderFee);
        held = after;
        if (!dollarFee(one, fee)) {
          open = null;
          continue;
        }
        if (before === ZERO || (after !== ZERO && before > ZERO !== after > ZERO)) {
          // One fill can end a trade and begin the next: its fee is shared by size.
          const share = feeForNext(fee, bare(after), one.amount);
          open = { from: time, realised: ZERO, fees: share, funding: ZERO, carried: share, parted: false, ours: one.builderFee > ZERO };
        } else if (after === ZERO) open = null;
        else if (open && bare(after) > bare(before)) {
          open.fees += fee;
          open.carried += fee;
        } else if (open) {
          if (one.made === null) {
            open = null;
            continue;
          }
          open.realised += one.made;
          open.fees += fee;
          open.carried = up(open.carried * bare(after), bare(before));
          open.parted = true;
        }
      }
    }
    // An opening day's aggregate is attached to its first fill, once the trade exists.
    if (open) {
      open.funding += daily;
      open.carried += daily;
    }
  }
  const walked: WalkedSymbol = { open, held };
  bySymbol.set(symbol, walked);
  return walked;
}

/**
 * Null: where this trade began, or a part of it, isn't in what was read, or a day's sum of funding is another trade's too. Then nobody knows what it cost, and no figure is said.
 * Only the exchange's own "held before this fill" proves a beginning, so older trades in the same market don't matter.
 */
export function soFar(position: VenuePosition, fills: readonly VenueFill[], payments: readonly VenueFundingPayment[]): SoFar | null {
  const { open, held } = walkSymbol(position.symbol, fills, payments);
  const size = dec(position.size);
  if (!open || size === null || held !== (position.side === 'long' ? size : -size)) return null;
  const { from, realised, fees, funding, carried, parted, ours } = open;
  return {
    net: str(sub(sub(realised, fees), funding)),
    realised: str(realised),
    fees: str(fees),
    funding: str(funding),
    carried: str(carried),
    parted,
    size: position.size,
    entry: position.entryPrice,
    from,
    ...(ours ? { ours } : {}),
  };
}

/** Still about this position. */
export const stillOf = (one: SoFar | null | undefined, position: VenuePosition): SoFar | null =>
  one && compare(dec(one.size)!, dec(position.size)!) === 0 && compare(dec(one.entry)!, dec(position.entryPrice)!) === 0 ? one : null;

/** Our fee on a way out, in hundredths of a percent: never more than they agreed to, because our door sends it at that and asks for nothing first. */
export function ourWayOut(
  { status, feeAgreed }: { status: Pick<VenueUp, 'builder'>; feeAgreed?: Facts['feeAgreed'] },
  way: OurWay = 'trade',
): string | null {
  const [asked, agreed] = [oursOn(status, way), dec(feeAgreed ?? null)];
  return asked !== null && agreed !== null && compare(agreed, dec(asked) ?? ZERO) < 0 ? feeAgreed! : asked;
}
/** What leaving at the market costs, ours included, in hundredths of a percent. Null: the exchange's fee isn't known. */
export function wayOutBps(
  { market, ...own }: { market: Pick<Facts['market'], 'takerFeeBps'> } & Parameters<typeof ourWayOut>[0],
  way: 'trade' | 'sale' = 'trade',
): ReturnType<typeof add> | null {
  const taker = market.takerFeeBps.known ? dec(market.takerFeeBps.value) : null;
  const ours = dec(ourWayOut(own, way) ?? '0');
  return taker === null || ours === null ? null : add(taker, ours);
}

/** What that part of the position carries of its fees and funding so far. */
export const carriedBy = (sum: SoFar, size: string): Amount => up(dec(sum.carried)! * dec(size)!, dec(sum.size)!);

/** A part that closes first: it leaves the position, and what it brings counts in the whole trade. */
export interface First {
  readonly size: string;
  readonly price: string;
}
type Whole = Pick<VenuePosition, 'side' | 'size' | 'entryPrice'>;
/** What stays open after that part, and what the trade made by then. */
const afterFirst = (position: Whole, sum: SoFar, bps: Amount, first: First | undefined) => ({
  size: sub(dec(position.size)!, first ? dec(first.size)! : ZERO),
  net: add(dec(sum.net)!, first ? leaves(position, first.size, first.price, bps) : ZERO),
});

/** The whole trade closed at this price: every fee, its funding and what closed before. */
export function wholeAt(position: Whole, sum: SoFar, price: string, bps: Amount, first?: First): Amount {
  const { size, net } = afterFirst(position, sum, bps, first);
  return add(net, leaves(position, str(size), price, bps));
}

/**
 * The first price on the market's step at which the whole trade loses nothing: its fees, that of leaving too, its funding and what
 * closed before. Null: there is no such price, because the trade is ahead at every one, or behind at every one.
 */
export function evenAt(position: Whole, sum: SoFar, market: Facts['market'], bps: Amount, first?: First): string | null {
  const { size, net } = afterFirst(position, sum, bps, first);
  if (size <= ZERO) return null;
  const long = position.side === 'long';
  let exact: Amount;
  try {
    exact = breakevenAt({ side: position.side, size, entryPrice: dec(position.entryPrice)!, openingFees: -net, closeFeeBps: bps });
  } catch {
    return null;
  }
  let at = toStep(exact, market, long);
  // A fee rounds up, so on the exact price a trade can still lose the last digit.
  for (let i = 0; i < 4 && at > ZERO; i += 1) {
    if (wholeAt(position, sum, str(at), bps, first) >= ZERO) return str(at);
    const step = dec(priceStepOf(market, str(at)))!;
    at = toStep(long ? at + step : at - step, market, long);
  }
  return null;
}

/** On the market's step, never past the price: up for a long, down for a short. */
export function toStep(price: Amount, market: Facts['market'], up: boolean): Amount {
  if (price <= ZERO) return ZERO;
  const step = dec(priceStepOf(market, str(price)))!;
  const down = price - (price % step);
  return up && down !== price ? down + step : down;
}
/** The nearest price on the market's step, as the screen beside the words shows it: an average can have eighteen digits. */
export const nearStep = (price: Amount, market: Parameters<typeof priceStepOf>[0]): Amount => {
  const half = dec(priceStepOf(market, str(price)))! / 2n;
  return price + half - ((price + half) % (half * 2n));
};
