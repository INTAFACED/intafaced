/**
 * What buying or selling a coin does, exactly: first from what is known this moment, then from the price our service fixed. Every
 * rounding goes against the person: what they pay goes up, what reaches them goes down.
 */
import { div, mul } from '@intafaced/money-math';
import { centsDown, centsUp } from '../../base/cents.ts';
import { money } from '../../base/format.ts';
import { marketFeeRate } from '@intafaced/venue-contracts';
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import type { ConvertPair, ConvertQuote } from '../../../features/trade/venue-convert-api';
import type { VenueApi, VenueFeeRates, VenueMarket } from '../../../features/trade/plain';
import type { Draft, Preview } from '../../plug';
import { taken, type Depth } from '../orders/cost';
import type { Found } from '../orders/rules';
import { shown, type Refusal } from '../orders/words';

export type CoinSide = 'buy' | 'sell';
export type CoinDraft = Extract<Draft, { do: 'open' | 'close' }>;
export const refusal = (refused: string, words: string): Refusal => ({ refused, words });

/** The market of one coin around this moment. Null: not known, and never counted as nothing. */
export interface Around {
  readonly bid: string | null;
  readonly ask: string | null;
  /** The worst price an order of now may get. */
  readonly limit: string | null;
  /** How far that is from the best one. */
  readonly slip?: Preview['slip'];
  readonly depth: Depth | null;
  /** What the exchange takes, and what we take from a sale, in hundredths of a percent. */
  readonly venueBps: string | null;
  readonly ownBps: string | null;
}
/** What a person can buy with, and how much of the coin is free to sell. */
export interface Have {
  readonly dollars: Scaled;
  readonly coin: Scaled;
  /** How much of the coin orders that wait keep aside. */
  readonly kept?: Scaled;
  /** Dollars that lie with the futures and can't buy a coin from there. */
  readonly aside: Scaled;
  /** Dollars that would buy a coin, but are held behind open trades and orders. */
  readonly held?: Scaled;
}
type Balances = Extract<Awaited<ReturnType<VenueApi['balances']>>, { ok: true }>['data']['value'];

/**
 * Where the exchange keeps two sides apart, only dollars on the side for coins can buy one. What isn't on a list that was read is none.
 */
export function sidesOf(
  balances: Balances,
  now: Pick<Extract<Awaited<ReturnType<VenueApi['accountMode']>>, { ok: true }>['data']['value'], 'mode' | 'spot' | 'perps'>,
  { base, quote }: Pick<ConvertPair, 'base' | 'quote'>,
): Have {
  const of = (rows: Balances | null, asset: string, part: 'free' | 'locked') =>
    dec(rows?.find((one) => one.asset === asset)?.[part]) ?? ZERO;
  const free = (rows: Balances | null, asset: string) => of(rows, asset, 'free');
  if (now.mode !== 'standard')
    return {
      dollars: free(balances, quote),
      coin: free(balances, base),
      kept: of(balances, base, 'locked'),
      aside: ZERO,
      held: of(balances, quote, 'locked'),
    };
  const coins = now.spot ?? balances;
  return {
    dollars: free(coins, quote),
    coin: free(coins, base),
    kept: of(coins, base, 'locked'),
    aside: now.perps ? free(now.perps, quote) : free(balances, `${quote}-PERP`),
    held: of(coins, quote, 'locked'),
  };
}

/**
 * A sale that leaves no whole step of the coin behind. The exchange takes it however little it is worth, and a smaller part only from its
 * smallest order on. What another order keeps aside counts as still there (Hyperliquid's test network, 25 Dec 2026).
 */
export const sellsAll = ({ coin, kept = ZERO }: Pick<Have, 'coin' | 'kept'>, size: Scaled, lot: string): boolean =>
  size > ZERO && size >= downTo(add(coin, kept), lot);

/** What a sale does to all somebody has of the coin, for its title: selling all that is free is only a part while a loan or an order holds the rest. */
export const saleDoes = (have: Pick<Have, 'coin' | 'kept'>, size: Scaled, lot: string): Pick<Preview, 'effect' | 'partHeld'> => ({
  effect: sellsAll(have, size, lot) ? 'closes' : 'shrinks',
  ...((have.kept ?? ZERO) > ZERO ? { partHeld: true } : {}),
});

/** Only the free balance can be sold. A whole step left over is a choice, not a rounding remainder. */
export function unsoldStep(free: Scaled, size: Scaled, base: string, lot: string): Found[] {
  const left = sub(free, size);
  if (size <= ZERO || left <= ZERO || left >= (dec(lot) ?? ZERO)) return [];
  return [
    {
      field: 'size',
      code: 'next.dust_stays',
      words: `${shown(str(left))} ${base} can’t be sold: ${base} trades in increments of ${shown(lot)}.`,
      weight: 'warns',
    },
  ];
}

/** Said where a purchase needs dollars that lie on the other side. Null when both sides together wouldn't pay for it either. */
export function apartWords({ dollars, aside }: Have, needs: Scaled, quote: string): string | null {
  if (aside <= ZERO || (dollars > ZERO && add(dollars, aside) < needs)) return null;
  const lies = `${getsCents(aside)} ${quote}`;
  const where =
    dollars > ZERO
      ? `Available to buy: ${getsCents(dollars)} ${quote}. Another ${lies} is in your futures balance.`
      : `Your ${lies} is in your futures balance.`;
  return `${where} One balance uses the same dollars to buy coins and as margin for your trades. Your wallet signs once.`;
}

type Rate = VenueFeeRates['takerFeeBps'];
/** What this account pays in one market of coins: what the market says itself, or the account's own rate by the market's terms. */
export function ownRate(listed: Rate, terms: VenueMarket['feeTerms'], own: Rate): Rate {
  if (listed.known) return listed;
  if (!own.known || !terms) return own;
  if (!terms.known) return { known: false };
  const [feeTimes, rebateTimes] = [dec(terms.value.feeTimes)!, dec(terms.value.rebateTimes)!];
  const rate = marketFeeRate({ known: true, value: dec(own.value)! }, { known: true, value: { feeTimes, rebateTimes } });
  return rate.known ? { known: true, value: str(rate.value) } : { known: false };
}
export interface Figures {
  readonly side: CoinSide;
  readonly size: Scaled;
  /** What leaves and what arrives, every fee counted. */
  readonly gives: Scaled;
  readonly gets: Scaled;
  /** At the worst price it may get: the most a buyer gives, the least a seller gets. */
  readonly worst: Scaled;
  readonly gross: Scaled;
  readonly average: Scaled;
  /** No part of it goes at a worse price than this. */
  readonly limit: Scaled;
  /** In dollars. */
  readonly fees: { readonly venue: Scaled; readonly own: Scaled };
  /** What the size costs beyond the best price. */
  readonly slippage: Scaled;
}

const BPS = dec('10000')!;
const shareOf = (value: Scaled, bps: Scaled): Scaled => div(mul(value, bps, 'ceil'), BPS, 'ceil');
const apart = (a: Scaled, b: Scaled): Scaled => (a > b ? sub(a, b) : sub(b, a));

export const downTo = (value: Scaled, step: string): Scaled => {
  const one = dec(step) ?? ZERO;
  return one > ZERO ? (value / one) * one : value;
};
export const upTo = (value: Scaled, step: string): Scaled => {
  const down = downTo(value, step);
  return down === value ? value : add(down, dec(step)!);
};

/** Money in cents: what is paid is never shown smaller than it is, and what arrives never larger. */
export const paysCents = (value: Scaled): string => money(str(centsUp(value)));
export const getsCents = (value: Scaled): string => money(str(centsDown(value)));

/** What it would do now. Null: too little is known to say. */
export function estimate(side: CoinSide, size: Scaled, around: Around): Figures | null {
  const [best, limit] = [dec(side === 'buy' ? around.ask : around.bid), dec(around.limit)];
  const [venueBps, ownBps] = [dec(around.venueBps), side === 'buy' ? ZERO : dec(around.ownBps)];
  if (best === null || limit === null || venueBps === null || ownBps === null || size <= ZERO) return null;
  const book = taken(around.depth, side, str(size));
  const gross = book?.paid ?? mul(size, best, side === 'buy' ? 'ceil' : 'floor');
  const average = dec(book?.average) ?? best;
  // The exchange takes its fee of a purchase in the coin.
  if (side === 'buy') {
    const fee = shareOf(size, venueBps);
    const fees = { venue: mul(fee, average, 'ceil'), own: ZERO };
    const slippage = apart(gross, mul(size, best, 'half-up'));
    return { side, size, gives: gross, gets: sub(size, fee), worst: mul(size, limit, 'ceil'), gross, average, limit, fees, slippage };
  }
  return sold({ size, gross, average, limit, best, fees: { venue: shareOf(gross, venueBps), own: shareOf(gross, ownBps) } });
}

/** A fee is a share of the price, so at the worst price it is no more than it is here. */
function sold({
  size,
  gross,
  average,
  limit,
  best,
  fees,
}: Pick<Figures, 'size' | 'gross' | 'average' | 'limit' | 'fees'> & { best: Scaled }): Figures {
  const both = add(fees.venue, fees.own);
  const slippage = apart(gross, mul(size, best, 'half-up'));
  const worst = sub(mul(size, limit, 'floor'), both);
  return { side: 'sell', size, gives: size, gets: sub(gross, both), worst, gross, average, limit, fees, slippage };
}

const FEE_UNKNOWN = refusal('next.fee_unknown', 'Fee unavailable right now, so nothing can be sent. Try again in a moment.');
const PRICE_UNKNOWN = refusal('next.price_unknown', 'The full cost isn’t known right now, so nothing can be sent.');

/**
 * What our service fixed, as the person reads it. It refuses whatever isn't known: a fee, how much of it goes through, or at what price.
 */
export function fixed(q: ConvertQuote, pair: ConvertPair): Figures | Refusal {
  const [size, limit, best, most] = [dec(q.size), dec(q.limitPrice), dec(q.bestPrice.price), dec(q.maxCost)];
  if (size === null || limit === null || best === null || most === null || size <= ZERO || limit <= ZERO) return PRICE_UNKNOWN;
  if (!q.venueFee.known) return FEE_UNKNOWN;
  if (!q.fill.known || q.fill.averagePrice === null) return PRICE_UNKNOWN;
  const [fee, goes, average] = [dec(q.venueFee.amount), dec(q.fill.amount), dec(q.fill.averagePrice)];
  if (fee === null) return FEE_UNKNOWN;
  if (goes === null || average === null || average <= ZERO) return PRICE_UNKNOWN;
  if (compare(goes, size) < 0)
    return refusal(
      'next.too_thin',
      `Only about ${shown(str(goes))} of ${shown(str(size))} ${pair.base} would fill near this price. Enter a smaller amount.`,
    );
  if (q.side === 'buy') {
    const inCoin = q.venueFee.asset === pair.base;
    if (q.builderFee.kind !== 'none' || (!inCoin && q.venueFee.asset !== pair.quote)) return FEE_UNKNOWN;
    const gross = mul(size, average, 'ceil');
    const extra = inCoin ? ZERO : fee;
    const gets = inCoin ? sub(size, fee) : size;
    if (gets <= ZERO) return FEE_UNKNOWN;
    return {
      side: 'buy',
      size,
      gives: add(gross, extra),
      gets,
      worst: add(most, extra),
      gross,
      average,
      limit,
      fees: { venue: inCoin ? mul(fee, average, 'ceil') : fee, own: ZERO },
      slippage: apart(gross, mul(size, best, 'half-up')),
    };
  }
  if (q.builderFee.kind !== 'quote_asset' || !q.builderFee.amount.known || q.venueFee.asset !== pair.quote) return FEE_UNKNOWN;
  const own = dec(q.builderFee.amount.value);
  if (own === null) return FEE_UNKNOWN;
  const made = sold({ size, gross: mul(size, average, 'floor'), average, limit, best, fees: { venue: fee, own } });
  return made.worst > ZERO ? made : refusal('next.too_small', 'Fees would exceed the proceeds. Enter a larger amount.');
}

/** What the person agrees to: the amount, the coin, the direction, the fee, the worst price and the least that arrives. */
export function wordsOf(f: Figures, { base, quote }: Pick<ConvertPair, 'base' | 'quote'>): string {
  const [size, limit, fees] = [shown(str(f.size)), shown(str(f.limit)), paysCents(add(f.fees.venue, f.fees.own))];
  if (f.side === 'buy')
    return `Buy ${size} ${base} at market for about ${paysCents(f.gives)} ${quote}, at most ${paysCents(f.worst)} ${quote}. You receive ${shown(str(f.gets))} ${base} after a fee of about ${fees} ${quote}. Anything above ${limit} ${quote} stays unfilled.`;
  return `Sell ${size} ${base} at market for about ${getsCents(f.gets)} ${quote} after fees of about ${fees} ${quote}, at least ${getsCents(f.worst)} ${quote} if all of it fills. Anything below ${limit} ${quote} stays unsold.`;
}
