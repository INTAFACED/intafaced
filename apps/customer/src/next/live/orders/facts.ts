import { COOL_DOWN_GET } from '@intafaced/contracts/trade-cool-down-procedures';
import { DAILY_LOSS_GET } from '@intafaced/contracts/trade-daily-loss-procedures';
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import {
  withOwnRates,
  type VenueApi,
  type VenueBestPrices,
  type VenueFeeRates,
  type VenueIsolatedMargin,
  type VenueLeverage,
  type VenueMarket,
  type VenueOrder,
  type VenuePosition,
  type VenueUp,
} from '../../../features/trade/plain';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { freeIn, freeOnce, heldMore, modeIn } from '../../base/free-in';
import type { OwnSlips } from '../../base/slippage';
import type { Dec } from '../../plug';
import type { Rules } from '../../plug/rest';
import { ownRate, sidesOf, type Have } from '../moves/coin-figures';
import { mostOfOurs } from '../our-fee';
import { metIn } from '../rest/met';
import { behindMarket, belowZero, keptBy, opens, opposes, reckoned, spareFor, type Money } from './aside';
import type { OwedExit } from './guards';
import { soFar, type SoFar } from './so-far';
import type { Pieces } from './still-trades';
import { tradesOf } from '../trades-of';
import { refusedAs, tradesCoins, type Refusal } from './words';

/** No market order on a price older than this. */
export const PRICE_LIVES_MS = 15_000;

/** Everything a decision about one market rests on, read from the exchange itself and from our own service. */
export interface Facts {
  readonly owner: string;
  readonly status: VenueUp;
  readonly market: VenueMarket;
  /** Null when it can't be read, and when it is too old to trade on. */
  readonly best: VenueBestPrices | null;
  /** How far past the best price a market order may go. Null: not known, so no market order. */
  readonly capBps: string | null;
  /** The person's own limits, for an order that names none. Their stop keeps its own. */
  readonly slips?: OwnSlips;
  readonly positions: readonly VenuePosition[];
  readonly orders: readonly VenueOrder[];
  /** Stops and targets our engine still owes a position. Null: not known. */
  readonly owed: readonly OwedExit[] | null;
  /** Where each list of markets has money of its own: the figures of this market's list (`behindMarket`). */
  readonly summary: Money | null;
  readonly leverage: VenueLeverage | null;
  /** The money or the leverage above is missing only because it couldn't be read just now. */
  readonly moneyUnread?: true;
  /** The rule of the person's own that is met now: the day's loss, a pause after a loss, or being done. One that only warns stops nothing. */
  readonly ownRule: Rules['met'];
  /** Their rules couldn't be read. Our service checks them once more before an order goes out, so this is said and stops nothing here. */
  readonly rulesUnread?: true;
  /** Our engine may set a stop on each part of an order that fills in parts. Null: that can't be read. */
  readonly stopsAllowed: boolean | null;
  /** Our fee is approved, or there is none. Null: that can't be read. */
  readonly feeAllowed: boolean | null;
  /** The most this wallet agreed to as our fee, which may be less than what we ask now. Absent: there is none, or that can't be read. */
  readonly feeAgreed?: string | undefined;
  /** Only for a market of coins: what buys one, and how much of it is free to sell. Null: that can't be read. */
  readonly coins?: Have | null;
  /** What the open trade in this market made or lost so far. Null: that can't be told. */
  readonly soFar?: SoFar | null;
  /** Only for a change of the margin of a trade that has its own: what it holds. Null: that can't be read. */
  readonly ownMargin?: VenueIsolatedMargin | null;
  /** The wallet signs only this by itself, so no stop or target can be set anew after it. */
  readonly setsNone?: true;
  /** Only for a first look: the permissions, the limits and the account's own fee are still being read. */
  readonly partial?: true;
  /** What the exchange works off over time, in every market. Only said beside a close or a stop, and never in its way. */
  readonly overTime?: Pieces;
  /** Only where this market's list counts in another dollar coin: what one of it was worth then, by which typed dollars become that coin. Null: not known. */
  readonly rate?: Dec | null;
  /** When the exchange said what is open and what rests, by its own clock: the older of the two. */
  readonly saidAt: number;
  readonly at: number;
}

/** The position at another size or price: what the exchange said it is worth was for the old one. */
export function changed(one: VenuePosition, to: Partial<Pick<VenuePosition, 'size' | 'markPrice'>>): VenuePosition {
  const { value: _before, ...rest } = one;
  return { ...rest, ...to };
}

/** The same moment with one market's price changed. */
export const shifted = (f: Facts, price: string): Facts => ({
  ...f,
  market: { ...f.market, mark: { known: true, value: price } },
  best: { symbol: f.market.symbol, bid: price, ask: price },
  positions: f.positions.map((one) => (one.symbol === f.market.symbol ? changed(one, { markPrice: price }) : one)),
});

export const positionIn = (f: Facts): VenuePosition | null => f.positions.find((p) => p.symbol === f.market.symbol) ?? null;

type Mode = VenuePosition['marginMode'];
/** The margin an order in this market would have. */
function modeOf(f: Facts, mode?: Mode): Mode | null | undefined {
  const [only, ...more] = f.market.marginModes ?? [];
  return mode ?? modeIn({ isolatedOnly: only === 'isolated' && more.length === 0 }, positionIn(f)?.marginMode, f.leverage?.marginMode);
}
/**
 * What an order in this market may use. `mode`: the margin it would have, where that isn't what is set there now. `side`: an order on that side, which
 * may also use what waits on the other side keeps more. Null: it isn't known.
 */
export function freeFor(f: Facts, mode?: Mode, side?: VenueOrder['side']): string | null {
  const free = f.summary && freeIn(f.summary, f.market.symbol, modeOf(f, mode), side && (side === 'buy' ? 'long' : 'short'));
  const [spare] = (side && spareFor(side, f.market.symbol, f)) || [ZERO];
  return freeOnce(free, str(-spare));
}
/** The account with another figure wherever it says what may be used. One that isn't known stays unknown. */
const withFree = (now: Money, to: (was: string) => string | null): Money => {
  const then = (was: string | null) => (was === null ? null : to(was));
  return {
    ...now,
    free: then(now.free),
    ...(now.freeIsolated === undefined ? {} : { freeIsolated: then(now.freeIsolated) }),
    ...(now.freeOn ? { freeOn: now.freeOn.map((one) => ({ ...one, free: then(one.free) })) } : {}),
  };
};
/** What a step sets free, and what was free before it: what the exchange `said`, and what it `was`, below zero where more was kept than there is. */
export interface Frees {
  readonly said: Scaled | null;
  readonly was: Scaled | null;
  readonly by: Scaled | null;
}
const isBelow = (said: Scaled | null): boolean => said !== null && said <= ZERO;
export function freesIn(f: Facts, by: Scaled | null, mode?: Mode): Frees {
  const said = dec(freeFor(f, mode));
  return { said, was: isBelow(said) ? belowZero(f, f.market.symbol, modeOf(f, mode) === 'cross') : said, by };
}
/**
 * What an order may use once all of these are done. What comes free fills first what was short, and until that is full the exchange says zero.
 * Null: how much that is isn't known.
 */
export function freeAfter(steps: readonly Frees[]): string | null {
  const [first] = steps;
  if (!first || steps.some(({ by }) => by === null)) return null;
  const by = steps.reduce((sum, one) => add(sum, one.by!), ZERO);
  const from = by > ZERO ? first.was : first.said;
  const then = from === null ? null : add(from, by);
  return then === null ? null : str(then > ZERO ? then : ZERO);
}
/**
 * The same for the dollars that can buy a coin. Where they are one balance with what stands behind the trades, a trade that is open can keep back more
 * than there is of them too, and nobody says how much.
 */
export function dollarsIn(f: Facts, by: Scaled | null): Frees {
  const said = f.coins?.dollars ?? null;
  const apart = f.summary !== null && f.summary.whole === undefined && !f.status.venue.practice;
  const sure = !isBelow(said) || apart || f.positions.every((one) => dec(one.size) === ZERO);
  return { said, was: sure ? said : null, by };
}
/** The account with this much more to use, in each figure that says it. Below zero: still not enough. Null: nobody knows how much. */
export function withMoreFree(f: Facts, by: Scaled | null): Money | null {
  const { summary } = f;
  if (!summary || by === ZERO) return summary;
  const more = (was: string | null, really: () => Scaled | null): string | null => {
    const from = isBelow(dec(was)) ? really() : dec(was);
    return from === null || by === null ? null : str(add(from, by));
  };
  const free = more(summary.free, () => belowZero(f, '', true));
  const alone = more(summary.freeIsolated === undefined ? summary.free : summary.freeIsolated, () => belowZero(f, '', false));
  return {
    ...summary,
    free,
    ...(summary.freeIsolated === undefined && alone === free ? {} : { freeIsolated: alone }),
    ...(summary.freeOn
      ? { freeOn: summary.freeOn.map(({ dex, free: was }) => ({ dex, free: more(was, () => belowZero(f, `${dex}:`, false)) })) }
      : {}),
  };
}

type Set = Pick<VenueLeverage, 'leverageBps'>;
/** Own orders that wait in this market and keep dollars, and what each of them, or all together, keep more once it is set to another leverage. */
function waitingAt(f: Facts, to: Set) {
  const [trade, from] = [positionIn(f), positionIn(f) ?? f.leverage];
  const waits =
    from?.leverageBps === to.leverageBps ? [] : f.orders.filter((o) => o.symbol === f.market.symbol && opens(o) && keptBy(o, f) !== ZERO);
  // Those against an open trade close a part of it first, so what they keep only the exchange knows.
  const known = from !== null && waits.every((o) => keptBy(o, f) !== null && !(trade && opposes(o, trade.side)));
  const at = ({ leverageBps }: Set) => str((dec(String(leverageBps)) ?? ZERO) / 10_000n);
  const more = (some: readonly VenueOrder[]): string | null =>
    known
      ? heldMore(
          some.map((o) => ({ side: o.side, size: reckoned(o, f), price: o.price })),
          { from: at(from), to: at(to), adds: f.status.venue.practice === true },
        )
      : null;
  return { waits, more };
}
/** How many own orders wait in this market, and how much more they keep once it is set to that leverage. Below zero: less. Null: it isn't known. */
export function keepMore(f: Facts, to: Set): { readonly many: number; readonly more: Scaled | null } {
  const { waits, more } = waitingAt(f, to);
  return { many: waits.length, more: waits.length === 0 ? ZERO : dec(more(waits)) };
}
/**
 * The same moment once this market is set to another leverage. What own orders that wait there keep is reckoned anew, so more or less is free, and
 * what is free can come out below zero: then it isn't enough.
 */
export function atLeverage(f: Facts, to: VenueLeverage): Facts {
  const { waits, more } = waitingAt(f, to);
  const all = waits.length === 0 ? '0' : more(waits);
  const kept = (o: VenueOrder): string => {
    const by = dec(more([o]));
    // Without a number the order says that it keeps something, and nobody knows how much.
    return by === null ? '' : str(add(dec(o.locked)!, by));
  };
  return {
    ...f,
    leverage: to,
    orders: f.orders.map((o) => (waits.includes(o) ? { ...o, locked: kept(o) } : o)),
    summary: f.summary && withFree(f.summary, (was) => (all === null ? null : freeOnce(was, all))),
  };
}

/** How much is open: above zero a long, below it a short. */
const openIn = (one: VenuePosition | null): Scaled | null => {
  if (!one) return ZERO;
  const size = dec(one.size);
  return size === null ? null : one.side === 'long' ? size : -size;
};
/**
 * What is open in a market once an order there filled. Undefined: the account doesn't say what was open before and what filled of it make, so its
 * answer may be older than the order, and nobody says from it that a trade is open or closed.
 */
export function openAfter(
  was: VenuePosition | null,
  order: { readonly side: 'buy' | 'sell'; readonly filled: string },
  now: VenuePosition | null,
): { side: 'long' | 'short'; size: string } | null | undefined {
  const [before, filled, after] = [openIn(was), dec(order.filled), openIn(now)];
  if (before === null || filled === null || after === null) return undefined;
  if (after !== (order.side === 'buy' ? add(before, filled) : sub(before, filled))) return undefined;
  return now && after !== ZERO ? { side: now.side, size: now.size } : null;
}

type Read = Pick<
  VenueApi,
  | 'markets'
  | 'bestPrices'
  | 'positions'
  | 'openOrders'
  | 'entryExits'
  | 'accountSummary'
  | 'leverage'
  | 'protectionAgent'
  | 'builderFeeApproval'
  | 'balances'
  | 'accountMode'
>;
interface Reading {
  /** Before an opening order leaves, a setting from the ticket's earlier look is too old. */
  readonly checkLeverage?: boolean;
  readonly venue: Read;
  readonly api: Pick<ApiClient, 'call'>;
  readonly status: VenueUp;
  readonly owner: string;
  /** What this account pays for futures and for coins, for a market that doesn't say it. Null: not known. */
  readonly rates: Promise<{ readonly perpetual: VenueFeeRates; readonly spot: VenueFeeRates } | null>;
}

const DAY_MS = 86_400_000;
/** Most trades are younger than a week. An older one is looked for further back, once. */
const BACK_MS = [7 * DAY_MS, 90 * DAY_MS] as const;

/** What the trade on one market made or lost so far, from the exchange's own fills and funding. Null: that can't be told. */
export async function readSoFar(
  venue: Pick<VenueApi, 'fills' | 'fundingPayments'>,
  owner: string,
  position: VenuePosition,
): Promise<SoFar | null> {
  for (const back of BACK_MS) {
    const sinceMs = Date.now() - back;
    const since = new Date(sinceMs).toISOString();
    // Round funding reads down to 00:00 UTC so older daily-aggregated opening-day rows are fetched.
    const fundingSince = new Date(Math.floor(sinceMs / DAY_MS) * DAY_MS).toISOString();
    const [fills, payments] = await Promise.all([venue.fills(owner, since), venue.fundingPayments(owner, fundingSince)]);
    if (!fills.ok || !payments.ok) return null;
    const found = soFar(position, fills.data.value, payments.data.value);
    if (found) return found;
  }
  return null;
}

const LOOKS = 3;
/**
 * What each trade earned that these orders just ended, by its market: the figure that its line in the list of trades shows, from the
 * exchange's own fills and funding. Its list can run a moment behind its answer. A trade that it doesn't show in time isn't in the map.
 */
export async function readResults(
  venue: Pick<VenueApi, 'fills' | 'fundingPayments'>,
  owner: string,
  closes: readonly { readonly market: string; readonly orders: readonly string[] }[],
): Promise<Map<string, string>> {
  const results = new Map<string, string>();
  let back = 0;
  for (let look = 0; look < LOOKS; look += 1) {
    const sinceMs = Date.now() - BACK_MS[back]!;
    const since = new Date(sinceMs).toISOString();
    const fundingSince = new Date(Math.floor(sinceMs / DAY_MS) * DAY_MS).toISOString();
    const [fills, payments] = await Promise.all([venue.fills(owner, since), venue.fundingPayments(owner, fundingSince)]);
    let older = false;
    if (fills.ok && payments.ok) {
      const trades = tradesOf(fills.data.value, payments.data.value);
      for (const { market, orders } of closes) {
        const ids = orders.map((id) => id.toLowerCase());
        const last = fills.data.value
          .filter((one) => one.symbol === market && ids.includes(one.venueClientOrderId?.toLowerCase() ?? ''))
          .reduce((latest, one) => Math.max(latest, Date.parse(one.filledAt)), 0);
        const trade = last > 0 ? trades.find((one) => one.market === market && one.closedAt === last) : undefined;
        if (trade) results.set(market, trade.result);
        // It closed, and it began before what was read.
        else if (last > 0 && back + 1 < BACK_MS.length) older = true;
      }
    }
    if (results.size === closes.length || look === LOOKS - 1) break;
    if (older) back += 1;
    else await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return results;
}

const valueOf = <T>(answer: ApiResult<{ value: T }>): T | null => (answer.ok ? answer.data.value : null);
const coinsIn = (
  balances: Awaited<ReturnType<Read['balances']>> | null,
  mode: Awaited<ReturnType<Read['accountMode']>> | null,
  market: VenueMarket,
): Pick<Facts, 'coins'> =>
  market.kind !== 'spot'
    ? {}
    : {
        coins:
          balances?.ok && mode?.ok
            ? sidesOf(balances.data.value, mode.data.value, { base: market.baseAsset, quote: market.quoteAsset })
            : null,
      };

/** The market with what this account pays in it. */
function withRates(market: VenueMarket, own: Awaited<Reading['rates']>): VenueMarket {
  if (!own) return market;
  if (market.kind !== 'spot') return withOwnRates([market], own.perpetual)[0] ?? market;
  const { feeTerms, makerFeeBps, takerFeeBps } = market;
  return {
    ...market,
    makerFeeBps: ownRate(makerFeeBps, feeTerms, own.spot.makerFeeBps),
    takerFeeBps: ownRate(takerFeeBps, feeTerms, own.spot.takerFeeBps),
  };
}

/**
 * All of it at once, so that a review and the check just before sending judge one moment. What a decision can't do without
 * refuses when it can't be read; the rest is null, and the rule that needs it says so. `early` hears of the market, its
 * price and the account as soon as they are there, for the first figures on a screen.
 */
export async function readFacts(
  { venue, api, status, owner, rates, checkLeverage }: Reading,
  symbol: string,
  early?: (facts: Facts) => void,
  signal?: AbortSignal,
): Promise<{ ok: true; facts: Facts } | { ok: false; refusal: Refusal }> {
  // A close need not wait for permissions. It must still use a fee answer that came before the position.
  const { builder } = status;
  let fee: Pick<Facts, 'feeAllowed' | 'feeAgreed'> = { feeAllowed: builder ? null : true };
  const allowed = Promise.all([
    venue.entryExits(owner, signal),
    venue.protectionAgent(owner, signal),
    builder
      ? venue.builderFeeApproval(owner, signal).then((most) => {
          if (!most.ok) return;
          const { value } = most.data;
          fee = { feeAllowed: compare(dec(value) ?? ZERO, dec(mostOfOurs(status)) ?? ZERO) >= 0, feeAgreed: value };
        })
      : null,
    // Without a limit the day isn't counted, so an order costs the exchange nothing extra.
    api.call(DAILY_LOSS_GET, { owner, terms: true }, { signal }),
    api.call(COOL_DOWN_GET, { owner }, { signal }),
    rates,
  ]);
  const coin = tradesCoins(symbol);
  const [markets, best, positions, orders, summary, leverage, balances, mode] = await Promise.all([
    venue.markets(signal),
    venue.bestPrices(symbol, signal),
    venue.positions(owner, signal),
    venue.openOrders(owner, signal),
    venue.accountSummary(owner, signal),
    // A coin has no leverage.
    coin ? null : venue.leverage(owner, symbol, signal, undefined, checkLeverage),
    coin ? venue.balances(owner, signal) : null,
    coin ? venue.accountMode(owner, signal) : null,
  ]);
  for (const needed of [markets, positions, orders]) if (!needed.ok) return { ok: false, refusal: refusedAs(needed) };
  const market = valueOf(markets)?.find((one) => one.symbol === symbol);
  if (!market) return { ok: false, refusal: { refused: 'next.market_unknown', words: `The exchange doesn't list ${symbol}.` } };
  // Ages are told apart by the exchange's clock alone: this computer's clock may be wrong.
  const newest = Math.max(...[best, positions, orders].map((one) => (one.ok ? Date.parse(one.data.asOf) : 0)));
  const alive = best.ok && best.data.value.symbol === symbol && newest - Date.parse(best.data.asOf) < PRICE_LIVES_MS;
  const seen = {
    owner,
    status,
    market,
    best: alive ? best.data.value : null,
    capBps: best.ok && best.data.slippageCapBps.known ? best.data.slippageCapBps.value : null,
    positions: valueOf(positions) ?? [],
    orders: valueOf(orders) ?? [],
    summary: summary.ok ? behindMarket(summary.data.value, symbol) : null,
    leverage: leverage && valueOf(leverage),
    ...(summary.ok && (!leverage || leverage.ok) ? {} : { moneyUnread: true as const }),
    ...coinsIn(balances, mode, market),
    saidAt: Math.min(...[positions, orders].map((one) => (one.ok ? Date.parse(one.data.asOf) : 0))),
    at: Date.now(),
  };
  early?.({ ...seen, owed: null, ownRule: null, stopsAllowed: true, ...fee, partial: true });
  const [owed, agent, , loss, pause, own] = await allowed;
  return {
    ok: true,
    facts: {
      ...seen,
      market: withRates(market, own),
      owed: owed.ok ? owed.data.exits : null,
      ownRule: metIn({ loss: loss.ok ? loss.data : null, pause: pause.ok ? pause.data : null }, seen.at),
      ...(loss.ok && pause.ok ? {} : { rulesUnread: true as const }),
      stopsAllowed: agent.ok ? agent.data.approved : null,
      ...fee,
    },
  };
}
