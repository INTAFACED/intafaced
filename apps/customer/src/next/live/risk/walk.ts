/**
 * "Can I walk away?" for the person's own account and the next day. The night's judge decides (`next/night/judge.ts`), and nothing here
 * knows a rule of its own: our reading of the account is put into the judge's shape, and its answer into the words and the one press of
 * the plug. What our reading can't tell stays null, and the judge makes a doubt of it. With a doubt nobody reads "You can go".
 */
import type { PublicAccount, PublicBook, PublicOrder, PublicPlace, PublicPosition, PublicTerms } from '@intafaced/account-reader';
import { dec, SCALE, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { noLess, usd } from '../../base/cents.ts';
import { exitProtectsNow } from '@intafaced/venue-contracts';
import type { VenueAccountMode, VenueMarket, VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { factsOf, type Sight } from '../../night/facts';
import { judge, type Judged } from '../../night/judge';
import type { WorstDay } from '../../night/rows';
import { div as divScaled, feeOn, text, type Look, type Price, type Rules } from '../../night/sums';
import type { Dec, Draft, MarketId, OverTime, Time } from '../../plug';
import type { Walk } from '../../plug/waits';
import { bareTradesLine } from '../../base/bare-trades';
import { knowingOurs, type Cover } from '../../base/cover';
import { firedWay } from '../../base/fired';
import { stopNoun } from '../../base/stop-words';
import { firedOf } from '../orders/guards';
import { twapLeft } from '../../base/spread';
import { coinOf } from '../orders/words';
import { num } from './words';

export type MarketRules = Pick<
  VenueMarket,
  | 'symbol'
  | 'kind'
  | 'baseAsset'
  | 'quoteAsset'
  | 'lotSize'
  | 'marginModes'
  | 'marginTiers'
  | 'marginAccount'
  | 'takerFeeBps'
  | 'mark'
  | 'funding'
>;
/** An order that goes on by itself, as its list says it. */
export type Piece = Pick<OverTime, 'id' | 'market' | 'side' | 'size' | 'filled' | 'closesOnly'>;
/** Our own reading of the account. Null everywhere: it wasn't read, and that is never "nothing there". */
export interface Own {
  readonly now: Time;
  /** When the oldest part of the positions, the orders and the money was true. Null: the newest read of one of them failed. */
  readonly at: Time | null;
  readonly positions: readonly VenuePosition[];
  readonly orders: readonly VenueOrder[];
  /** What protects each open trade, with what our server holds. The judge sees the exchange's orders alone, and its sentences are told with this. */
  readonly covers: ReadonlyMap<MarketId, Cover>;
  /** When an order was placed, by the id it has here. One that is missing has no date. */
  readonly placedAt: ReadonlyMap<string, Time>;
  readonly markets: readonly MarketRules[];
  /** When the marks in `markets` came. Null: the newest read failed. */
  readonly pricedAt: Time | null;
  /** The price of other exchanges, where somebody says it. */
  readonly index: (market: MarketId) => string | null;
  readonly book: (market: MarketId) => { readonly bids: Levels; readonly asks: Levels; readonly at: Time } | null;
  /** `mode: null`: the exchange named a kind we don't know. */
  readonly how: { readonly mode: VenueAccountMode | null } | null;
  /** What the shared positions of the exchange's own list stand on, open profit included. */
  readonly crossEquity: string | null;
  /** All USDC of an account that shares its money, open profit included, and when it was read. */
  readonly dollars: { readonly total: string; readonly at: Time } | null;
  readonly programs: readonly { readonly address: string; readonly name: string; readonly validUntil: string | null }[] | null;
  /** Addresses of the programs INTAFACED holds for this person, in small letters. */
  readonly ours: ReadonlySet<string>;
  readonly subAccountsInUse: number | null;
  readonly loans: string | null;
  /** The same dollars back every market, also those of another list. False: such a market says itself what backs it. */
  readonly onePot: boolean;
  /** The exchange takes targets for a part, and a stop stays on the rest when one of them is hit. */
  readonly partTargets: boolean;
  /** Markets that take no new position now. */
  readonly full: readonly MarketId[] | null;
  /** Orders that are worked off piece by piece, by the exchange or by our service (`base/spread.ts`), and what is left of each. */
  readonly sliced: readonly Piece[] | null;
  /** The last order there has no answer yet. */
  readonly silent: (market: MarketId) => boolean;
  /** Why it takes no orders now. Null: it does. */
  readonly closed: (market: MarketId) => string | null;
}
/**
 * What our own reading doesn't hold yet. The practice exchange says itself what is `owed` there, backs every market with the same practice money, and a
 * market there says itself how much of its cap is taken; one without a cap says nothing. On any other exchange loans and caps stay unknown, so with an
 * account that is safe in every other way the answer stays a doubt.
 */
export function untold(
  practice: boolean,
  markets: readonly Pick<VenueMarket, 'symbol' | 'openInterest'>[] | null,
  owed: string | null,
): Pick<Own, 'loans' | 'onePot' | 'full'> {
  if (!practice) return { loans: null, onePot: false, full: null };
  const full = markets?.filter(({ openInterest: open }) => {
    if (!open?.known) return false;
    const cap = dec(open.value.capSize);
    return cap !== null && of(open.value.size) >= cap;
  });
  // an answer that leaves the field out altogether says nothing about caps
  const told = markets?.every(({ openInterest }) => openInterest !== undefined);
  return { loans: owed, onePot: true, full: (told && full?.map(({ symbol }) => symbol)) || null };
}
type Levels = readonly { readonly price: string; readonly size: string }[];

const DAY_MS = 86_400_000;
const BPS = 10_000n;
/** A stop the exchange takes from us may fill this far past its price, and the judge counts on that much. */
const STOP_TAKES = SCALE / 10n;

const of = (value: string): Scaled => dec(value) ?? ZERO;

/** The exchange's own name of a market, which the judge knows them by: "BTC", "xyz:NVDA", and a coin bought outright as "PURR/USDC". */
export const nameOf = ({ kind, baseAsset, quoteAsset }: MarketRules): string =>
  kind === 'perpetual' ? baseAsset : `${baseAsset}/${quoteAsset}`;
const listOf = (coin: string): string => (coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');

/** Null: a part of its rules isn't known, and then no sum about it holds. */
function rulesOf(one: MarketRules, onePot: boolean): Rules | null {
  const coin = nameOf(one);
  const tiers = one.marginTiers?.known ? one.marginTiers.value : null;
  const own = one.marginAccount?.known ? one.marginAccount.value.collateralAsset : null;
  const money = onePot || listOf(coin) === '' ? 'USDC' : own;
  const taker = one.takerFeeBps.known ? dec(one.takerFeeBps.value) : null;
  if (one.kind !== 'perpetual' || tiers === null || tiers.length === 0 || money === null || taker === null) return null;
  if (tiers.some(({ maxLeverageBps }) => maxLeverageBps % Number(BPS) !== 0)) return null;
  return {
    coin,
    sizeDecimals: one.lotSize.split('.')[1]?.replace(/0+$/, '').length ?? 0,
    steps: tiers.map(({ fromNotional, maxLeverageBps }) => ({ from: of(fromNotional), maxLeverage: maxLeverageBps / Number(BPS) })),
    ownMarginOnly: !one.marginModes.includes('cross'),
    takerRate: taker / BPS,
    // Only a note beside the answer needs it, and the plug has none.
    kind: null,
    money,
  };
}
function priceOf(one: MarketRules, index: string | null): Price | null {
  const mark = one.mark.known ? dec(one.mark.value) : null;
  if (mark === null || mark <= ZERO) return null;
  const { funding } = one;
  if (!funding.known && funding.unread) return null;
  return {
    mark,
    index: dec(index) ?? mark,
    funding: funding.known ? (of(funding.value.rate) * 3_600n) / BigInt(funding.value.intervalSeconds) : ZERO,
    change: null,
  };
}

const positionOf = (one: VenuePosition, coin: string): PublicPosition => {
  const profit = of(one.unrealisedPnl);
  const own = one.marginMode === 'isolated';
  return {
    coin,
    side: one.side,
    size: of(one.size),
    value: times(of(one.size), of(one.markPrice)),
    profit,
    // Our reading leaves the open profit out of the money set apart for it, and the exchange counts it in.
    margin: own ? of(one.margin) + profit : of(one.margin),
    marginOwn: own,
    leverage: one.leverageBps / Number(BPS),
    forcedClose: one.liquidationPrice.known ? of(one.liquidationPrice.value) : null,
  };
};

function orderOf(one: VenueOrder, coin: string, placedAtMs: Time): PublicOrder {
  const { trigger } = one;
  const role = trigger && exitProtectsNow(one) ? trigger.role : null;
  const kind = trigger ? (role === 'stop_loss' ? 'stop' : role === 'take_profit' ? 'target' : 'unknown') : 'limit';
  return {
    id: idOf(one),
    coin,
    side: one.side,
    kind,
    size: of(one.remaining),
    price: of(one.price),
    trigger: trigger ? of(trigger.price) : null,
    triggersLimit: Boolean(trigger) && one.type !== 'market',
    closesOnly: one.reduceOnly,
    placedAtMs,
  };
}
const idOf = (one: VenueOrder): string => one.venueClientOrderId ?? one.venueOrderId ?? '';

const MODES = { standard: 'by list', unified: 'one for all', portfolio_margin: 'portfolio' } as const;

/** A position on shared money that we didn't read. Our reading knows it for the exchange's own list, or for an account that shares everything. */
const unbacked = (own: Own, coins: ReadonlyMap<MarketId, string>): VenuePosition | undefined =>
  own.how === null || own.how.mode === 'unified'
    ? undefined
    : own.positions.find(
        (one) => one.marginMode === 'cross' && (own.crossEquity === null || listOf(coins.get(one.symbol) ?? one.symbol) !== ''),
      );

/** The account as the judge reads any other. */
export function accountOf(own: Own, coins: ReadonlyMap<MarketId, string>): PublicAccount {
  const coin = (market: MarketId): string => coins.get(market) ?? market;
  // Those of an entry that hasn't filled go with it, and protect nothing yet.
  const orders = own.orders.filter((one) => one.waitsForEntry !== true);
  const undated = new Set(orders.filter((one) => own.placedAt.get(idOf(one)) === undefined).map((one) => one.symbol));
  const positions = own.positions.map((one) => positionOf(one, coin(one.symbol)));
  const lists = [...new Set(['', ...positions.map((one) => listOf(one.coin))])];
  const shares = own.how?.mode === 'unified';
  const terms: PublicTerms = {
    // The wallet that signs here is a person's: a vault and a sub-account have no key, and a trading key holds nothing.
    role: 'person',
    marginMode: own.how === null ? null : own.how.mode === null ? 'unknown' : MODES[own.how.mode],
    tradingKeys:
      own.programs?.map(({ address, name, validUntil }) => ({
        id: address.toLowerCase(),
        name,
        untilMs: validUntil === null ? null : Date.parse(validUntil),
      })) ?? null,
    dollars: shares && own.dollars !== null ? sub(of(own.dollars.total), sumOf(positions.map(({ profit }) => profit))) : null,
    loans: dec(own.loans),
    subAccountsInUse: own.subAccountsInUse,
    fullMarkets: own.full?.map(coin) ?? null,
  };
  return {
    atMs: own.at ?? 0,
    places: lists.map((list): PublicPlace => ({
      list,
      equity: list === '' ? of(own.crossEquity ?? '0') : ZERO,
      positions: positions.filter((one) => listOf(one.coin) === list),
    })),
    // A stop that hangs on a target is known by its time. Where one of them has none they all get the same: then it counts as hanging.
    // On an exchange with targets for a part it hangs on none, so it gets a time of its own.
    orders: orders.map((one) =>
      orderOf(
        one,
        coin(one.symbol),
        own.partTargets && one.trigger?.role === 'stop_loss' ? own.now : undated.has(one.symbol) ? 0 : (own.placedAt.get(idOf(one)) ?? 0),
      ),
    ),
    slicedOrders: (own.sliced ?? []).map((one) => ({
      id: one.id,
      coin: coin(one.market),
      closesOnly: one.closesOnly,
      rest: { side: one.side, size: of(twapLeft(one)) },
    })),
    dollarsAtMs: own.dollars?.at ?? null,
    terms,
  };
}

/** One look at this account, from now until this time tomorrow. */
function sightOf(own: Own, account: PublicAccount): Sight {
  const byCoin = new Map(own.markets.map((one) => [nameOf(one), one]));
  const known = new Map<string, Rules | null>();
  const look: Look = {
    now: own.now,
    market: (id) => {
      const market = byCoin.get(id);
      if (!known.has(id)) known.set(id, market ? rulesOf(market, own.onePot) : null);
      return known.get(id) ?? null;
    },
    live: (id) => {
      const market = byCoin.get(id);
      return market ? priceOf(market, own.index(market.symbol)) : null;
    },
    mark: (id) => look.live(id)?.mark ?? null,
  };
  const book = (id: string): PublicBook | null => {
    const market = byCoin.get(id);
    const read = market ? own.book(market.symbol) : null;
    const held = account.places.flatMap(({ positions }) => positions).find(({ coin }) => coin === id);
    if (read === null || held === undefined) return null;
    const plain = (rows: Levels) => rows.map(({ price, size }) => ({ price: of(price), size: of(size) }));
    const [bids, asks] = [plain(read.bids), plain(read.asks)];
    // Ours shows only the nearest lines. Where they don't hold the whole position, nothing is known about the market behind them.
    if (sumOf((held.side === 'long' ? bids : asks).map(({ size }) => size)) < held.size) return null;
    return { coin: id, atMs: read.at, bids, asks };
  };
  const ours = account.terms.tradingKeys?.filter(({ id }) => own.ours.has(id)).map(({ id }) => id) ?? [];
  return { until: own.now + DAY_MS, account, look, pricedAt: () => own.pricedAt, book, known: new Set(ours) };
}
/** The night's judge on it. Nothing stands in for a stop. */
export const judged = (own: Own, account: PublicAccount, worstDay?: Readonly<Record<MarketId, WorstDay>> | null): Judged =>
  judge(factsOf(sightOf(own, account)), {
    worstDay: worstDay ?? null,
    bare: (trades) => {
      const markets = new Map(own.markets.map((one) => [nameOf(one), one.symbol]));
      return bareTradesLine(trades.map((one) => ({ ...one, cover: own.covers.get(markets.get(one.market) ?? one.market) })))?.words ?? null;
    },
  });

/** The same look for whoever asks what may leave trading, and the market of each coin the exchange names. */
export function lookAt(own: Own): { readonly sight: Sight; readonly marketOf: (coin: string) => MarketId } {
  const coins = new Map(own.markets.map((one) => [one.symbol, nameOf(one)]));
  const markets = new Map(own.markets.map((one) => [nameOf(one), one.symbol]));
  return { sight: sightOf(own, accountOf(own, coins)), marketOf: (coin) => markets.get(coin) ?? coin };
}

const bareOf = ({ symbol, side, size, markPrice }: VenuePosition) => ({
  coin: coinOf(symbol),
  side,
  bareSize: size,
  mark: markPrice,
  pool: null,
});

const TITLES = { go: 'You can go', 'not yet': 'Not yet', 'cant tell': 'I can’t tell' } as const;
const say = (is: Walk['is'], line: string, fix: Draft | null = null): Walk => ({ is, words: TITLES[is], line, fix });

/** Whether the first thing that is missing is gone once this went through: a repair that repairs nothing isn't offered. */
function repairs(
  own: Own,
  account: PublicAccount,
  fix: Extract<Draft, { do: 'protect' }>,
  first: { id: string; coin: string },
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
): boolean {
  const held = account.places.flatMap(({ positions }) => positions).find(({ coin }) => coin === first.coin);
  if (held === undefined) return false;
  const long = held.side === 'long';
  const at = of(fix.stop);
  const stop: PublicOrder = {
    id: 'new',
    coin: first.coin,
    side: long ? 'sell' : 'buy',
    kind: 'stop',
    size: ZERO,
    price: times(at, long ? SCALE - STOP_TAKES : SCALE + STOP_TAKES),
    trigger: at,
    triggersLimit: false,
    closesOnly: true,
    placedAtMs: own.now,
  };
  // Setting a stop here takes the place of every stop the position has.
  const others = account.orders.filter((one) => one.coin !== first.coin || one.kind !== 'stop' || !one.closesOnly);
  return !judged(own, { ...account, orders: [...others, stop] }, worstDay).answer.why.some(({ id }) => id === first.id);
}

/** Whether applying all pulled stops in `set` clears the `together` reason in the judge itself. */
function repairsTogether(
  own: Own,
  account: PublicAccount,
  set: readonly { readonly coin: string; readonly stop: Dec }[],
  firstId: string,
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
): boolean {
  if (set.length === 0) return false;
  const targets = new Set(set.map((s) => s.coin));
  const added: PublicOrder[] = [];
  for (const { coin, stop: stopText } of set) {
    const held = account.places.flatMap(({ positions }) => positions).find((p) => p.coin === coin);
    if (held === undefined) return false;
    const long = held.side === 'long';
    const at = of(stopText);
    added.push({
      id: `new:${coin}`,
      coin,
      side: long ? 'sell' : 'buy',
      kind: 'stop',
      size: ZERO,
      price: times(at, long ? SCALE - STOP_TAKES : SCALE + STOP_TAKES),
      trigger: at,
      triggersLimit: false,
      closesOnly: true,
      placedAtMs: own.now,
    });
  }
  const others = account.orders.filter((one) => !targets.has(one.coin) || one.kind !== 'stop' || !one.closesOnly);
  return !judged(own, { ...account, orders: [...others, ...added] }, worstDay).answer.why.some(({ id }) => id === firstId);
}

/** Whether trimming `closeSize` of `coin` at market (paying taker fee) clears `firstId` in the judge itself. */
function repairsShrink(
  own: Own,
  account: PublicAccount,
  coin: string,
  closeSizeText: Dec,
  firstId: string,
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
): boolean {
  const closeSize = of(closeSizeText);
  if (closeSize <= ZERO) return false;
  const marketRule = own.markets.find((m) => nameOf(m) === coin);
  const rules = marketRule ? rulesOf(marketRule, own.onePot) : null;
  let found = false;
  let realizedProfit = ZERO;
  let fee = ZERO;
  let keepSize = ZERO;
  const places = account.places.map((place) => {
    const held = place.positions.find((p) => p.coin === coin);
    if (!held) return place;
    found = true;
    keepSize = held.size > closeSize ? held.size - closeSize : ZERO;
    const closed = held.size - keepSize;
    const mark = held.size > ZERO ? divScaled(held.value, held.size) : ZERO;
    fee = feeOn(rules, times(closed, mark));
    realizedProfit = held.size > ZERO ? (held.profit * closed) / held.size : ZERO;
    const positions = place.positions.flatMap((p) => {
      if (p.coin === coin) {
        if (keepSize <= ZERO) return [];
        const ratioProfit = (p.profit * keepSize) / p.size;
        const ratioMargin = (p.margin * keepSize) / p.size;
        return [
          {
            ...p,
            size: keepSize,
            value: (p.value * keepSize) / p.size,
            profit: ratioProfit,
            margin: p.marginOwn ? (ratioMargin > fee ? ratioMargin - fee : ZERO) : ratioMargin,
            forcedClose: null,
          },
        ];
      }
      // Recompute cross liquidation prices after the shared pot shrinks instead of keeping stale pre-trim values.
      return [!held.marginOwn && !p.marginOwn ? { ...p, forcedClose: null } : p];
    });
    const equity = held.marginOwn ? place.equity : place.equity - fee;
    return { ...place, equity, positions };
  });
  if (!found) return false;
  const orders = account.orders.flatMap((o) => {
    if (o.coin !== coin || !o.closesOnly) return [o];
    if (keepSize <= ZERO) return [];
    return [{ ...o, size: o.size === ZERO ? ZERO : o.size > keepSize ? keepSize : o.size }];
  });
  const dollars = account.terms.dollars === null ? null : account.terms.dollars + realizedProfit - fee;
  const next: PublicAccount = {
    ...account,
    places,
    orders,
    terms: { ...account.terms, dollars },
  };
  return !judged(own, next, worstDay).answer.why.some(({ id }) => id === firstId);
}

/** Exact total loss from now across all open trades once `moveCoin`'s stop is moved to `movePrice` (closing fees included). */
function lossAfterStop(own: Own, account: PublicAccount, moveCoin: string, movePrice: Dec): { loss: Dec; count: number } | null {
  const byCoin = new Map(own.markets.map((one) => [nameOf(one), one]));
  let totalLoss = ZERO;
  let count = 0;
  for (const place of account.places) {
    for (const pos of place.positions) {
      const m = byCoin.get(pos.coin);
      const rules = m ? rulesOf(m, own.onePot) : null;
      const mark = pos.size > ZERO ? divScaled(pos.value, pos.size) : ZERO;
      if (mark <= ZERO) return null;
      const stop =
        pos.coin === moveCoin
          ? of(movePrice)
          : (account.orders
              .filter((o) => o.coin === pos.coin && o.kind === 'stop' && o.closesOnly && o.trigger !== null)
              .map((o) => o.trigger!)
              .sort((a, b) => (pos.side === 'long' ? (a < b ? -1 : 1) : a > b ? -1 : 1))[0] ?? null);
      if (stop === null) return null;
      const move = pos.side === 'long' ? times(pos.size, sub(mark, stop)) : times(pos.size, sub(stop, mark));
      const loss = move + feeOn(rules, times(pos.size, stop));
      if (loss > ZERO) totalLoss += loss;
      count += 1;
    }
  }
  return totalLoss > ZERO && count > 0 ? { loss: text(totalLoss), count } : null;
}

/** Collect every judge-verified wide stop (`short === 0`) so Home, desk, phone, and "Am I safe?" offer the exact same price regardless of which market they name first. */
function collectStops(
  own: Own,
  account: PublicAccount,
  why: Judged['answer']['why'],
  markets: ReadonlyMap<string, MarketId>,
  ready: (market: MarketId) => boolean,
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
): Record<MarketId, Dec> {
  const out: Record<MarketId, Dec> = {};
  for (const item of why) {
    if (!item.wide || !item.market || !item.price || item.each) continue;
    const market = markets.get(item.market);
    if (!market || !ready(market)) continue;
    const stop = { do: 'protect', market, stop: item.price, target: 'keep' } as const;
    if (repairs(own, account, stop, { id: item.id, coin: item.market }, worstDay)) out[market] = item.price;
  }
  return out;
}

/** Lightweight entry point for Home/desk/phone stop sizing: runs the exact same judge without reading books, programs, or sub-accounts. */
export function testedStopsOf(own: Own, worstDay?: Readonly<Record<MarketId, WorstDay>> | null): Record<MarketId, Dec> {
  if (!worstDay || own.positions.length === 0) return {};
  const coins = new Map(own.markets.map((one) => [one.symbol, nameOf(one)]));
  const markets = new Map(own.markets.map((one) => [nameOf(one), one.symbol]));
  if (unbacked(own, coins)) return {};
  for (const one of own.positions) {
    if (firedOf(one, own.orders)) return {};
  }
  const account = accountOf(own, coins);
  const { answer } = judged(own, account, worstDay);
  if (answer.is !== 'not yet') return {};
  const ready = (market: MarketId): boolean => own.closed(market) === null && !own.silent(market);
  return collectStops(own, account, answer.why, markets, ready, worstDay);
}

/**
 * Whether nothing would be missing once `out` dollars have left the money its trades share, asked of the same judge. The exchange still
 * shows the forced closes of now, so the judge doubts its own of then. That doubt is ours: only what is missing counts.
 */
export function goesWithout(own: Own, out: Dec): boolean {
  const less = (amount: string): string => text(of(amount) - of(out));
  const then: Own = {
    ...own,
    crossEquity: own.crossEquity === null ? null : less(own.crossEquity),
    dollars: own.dollars && { ...own.dollars, total: less(own.dollars.total) },
  };
  const coins = new Map(own.markets.map((one) => [one.symbol, nameOf(one)]));
  return judged(then, accountOf(then, coins)).answer.why.length === 0;
}

/** A trade on money of its own can't cost more than that money. Whoever hears that its stop may not hold hears that too, rounded up to a cent. */
function atWorst(one: VenuePosition | undefined): string | null {
  if (one?.marginMode !== 'isolated') return null;
  const left = of(one.margin) + of(one.unrealisedPnl);
  return left > ZERO ? ` At worst you lose the ${usd(noLess(text(left)))} set aside for it.` : null;
}

/**
 * A stop is worked out in steps of a fifth, and a cent of the price can be enough for the next one. So the one that was offered last stays
 * the offer for as long as the same trade needs one, no step lies between the two, and it still repairs what is missing.
 */
function offeredBefore(one: VenuePosition | undefined, was: Extract<Draft, { do: 'protect' }> | null, now: Dec): Dec | null {
  if (!one || !was || was.market !== one.symbol || was.stop === now) return null;
  const mark = of(one.markPrice);
  const away = (stop: Dec): Scaled => (one.side === 'long' ? mark - of(stop) : of(stop) - mark);
  const [before, then] = [away(was.stop), away(now)];
  return before > ZERO && before * 4n >= then * 3n && before * 3n <= then * 4n ? was.stop : null;
}

/** The judge knows a market by its rules, and calls one without them unknown. One that is listed is known: then a part of its rules wasn't read. */
function unreadOf(own: Own, doubt: Judged['answer']['doubts'][number] | undefined): string | null {
  const one = own.markets.find((market) => doubt?.id === `unlisted:${nameOf(market)}`);
  if (!one) return null;
  const name = coinOf(one.symbol);
  return one.takerFeeBps.known ? `I couldn’t read the margin rules of ${name}.` : `I couldn’t read your fee on ${name}.`;
}

/** `was`: what the last look at this account offered. */
export function walkOf(own: Own, worstDay?: Readonly<Record<MarketId, WorstDay>> | null, was: Draft | null = null): Walk {
  const coins = new Map(own.markets.map((one) => [one.symbol, nameOf(one)]));
  const markets = new Map(own.markets.map((one) => [nameOf(one), one.symbol]));
  // The judge knows stops that wait. One that fired and still has a part to go is no reason to set another one, and none to leave.
  for (const one of own.positions) {
    const fired = firedOf(one, own.orders);
    if (fired)
      return say(
        'not yet',
        `The ${stopNoun(one.side)} on ${coinOf(one.symbol)} fired, and ${num(of(fired.left))} is still ${firedWay(one.side)[1]}. Nothing guarantees its price.`,
      );
  }
  const account = accountOf(own, coins);
  const { answer, opens, repairs: repairsBy } = judged(own, account, worstDay);
  const ready = (market: MarketId): boolean => own.closed(market) === null && !own.silent(market);
  const unread = unbacked(own, coins);
  if (unread) {
    // A trade without a stop is one whatever stands behind it. What it can cost hangs on that money, so no sum is said.
    const noStop = answer.why
      .filter(({ what }) => what === 'no stop')
      .map(({ market }) => own.positions.find((one) => coins.get(one.symbol) === market));
    const line = bareTradesLine(
      noStop.flatMap((one) => (one ? [{ ...bareOf(one), maxLoss: '0', cover: own.covers.get(one.symbol) }] : [])),
    );
    if (line) return { ...say('not yet', line.words), bare: noStop.flatMap((one) => (one ? [one.symbol] : [])) };
    return say('cant tell', `I couldn’t read the money behind your ${coinOf(unread.symbol)} position.`);
  }
  /** What the reasons `why` say, the first of them with its one press. */
  const told = (why: Judged['answer']['why']): Walk => {
    const first = why[0]!;
    let fixLoss: Dec | undefined;
    let fixLossCount: number | undefined;
    let tighten: Walk['tighten'];
    let extraLine = '';
    const shrinkFix = (shrink: NonNullable<typeof first.shrink>): Draft | null => {
      const id = markets.get(shrink.market);
      if (!id || !ready(id)) return null;
      if (shrink.holds && !repairsShrink(own, account, shrink.market, shrink.close, first.id, worstDay)) return null;
      return { do: 'close', market: id, share: shrink.share, kind: 'market' };
    };
    const fix = ((): Draft | null => {
      if (first.what === 'opens') {
        // One press cancels what waits in one market. After it the next one is named.
        const mine = own.orders.filter((one) => one.venueClientOrderId !== null && opens.some(({ id }) => id === idOf(one)));
        const market = mine.find((one) => !own.silent(one.symbol))?.symbol;
        return market === undefined
          ? null
          : { do: 'cancel', market, orders: mine.filter(({ symbol }) => symbol === market).map((one) => idOf(one)) };
      }
      if (first.what === 'together') {
        if (first.tighten && first.tighten.stops.length > 0) {
          const mapped = first.tighten.stops.map((s) => ({
            coin: s.market,
            market: markets.get(s.market),
            stop: s.price,
            loss: s.loss,
          }));
          if (
            mapped.every((s): s is { coin: string; market: MarketId; stop: Dec; loss: Dec } => Boolean(s.market && ready(s.market))) &&
            repairsTogether(own, account, mapped, first.id, worstDay)
          ) {
            const firstStop = mapped[0]!;
            fixLoss = first.tighten.loss;
            fixLossCount = first.tighten.covered;
            tighten = mapped.map(({ market, stop, loss }) => ({ market, stop, loss }));
            return { do: 'protect', market: firstStop.market, stop: firstStop.stop, target: 'keep' };
          }
        }
        if (first.shrink) return shrinkFix(first.shrink);
        return null;
      }
      const market = first.market === null ? undefined : markets.get(first.market);
      // More than one order of it would be needed, or it has to be made smaller first: then a price alone repairs nothing.
      if (market && first.price && !first.each && ready(market)) {
        const fresh = { do: 'protect', market, stop: first.price, target: 'keep' } as const;
        const before =
          first.what === 'late stop' && !first.wide && was?.do === 'protect'
            ? offeredBefore(
                own.positions.find((one) => one.symbol === market),
                was,
                first.price,
              )
            : null;
        const works = (one: typeof fresh): boolean => repairs(own, account, one, { id: first.id, coin: first.market! }, worstDay);
        const kept = before === null ? null : { ...fresh, stop: before };
        const stop = kept !== null && works(kept) ? kept : fresh;
        if (stop === kept || works(fresh)) {
          if (first.what === 'late stop') {
            const after = lossAfterStop(own, account, first.market!, stop.stop);
            if (after) {
              fixLoss = after.loss;
              fixLossCount = after.count;
            }
          }
          return stop;
        }
      }
      if (first.what === 'late stop' && first.shrink) {
        const shrunk = shrinkFix(first.shrink);
        if (shrunk) {
          const g = 'stop losses';
          extraLine = atWorst(own.positions.find((one) => one.symbol === market)) ?? ` Moving the ${g} closer isn’t enough.`;
          return shrunk;
        }
      }
      // Nothing we could offer makes it safe, but what it can cost is known.
      if (first.what === 'late stop') extraLine = atWorst(own.positions.find((one) => one.symbol === market)) ?? '';
      return null;
    })();
    const large = first.what === 'no stop' && first.each && first.market ? markets.get(first.market) : undefined;
    const size = large && own.positions.find((one) => one.symbol === large)?.size;
    const each = of(first.each ?? '0');
    const split = large && size && each > ZERO ? { market: large, parts: Number((of(size) + each - 1n) / each), each: text(each) } : null;
    const stops = worstDay ? collectStops(own, account, why, markets, ready, worstDay) : {};
    const more = why.length - 1;
    const rest = more === 0 ? '' : more === 1 ? ' One more thing is missing.' : ` ${more} more things are missing.`;
    // Trades without a stop are all named in one sentence, the judge's own.
    const out = say(
      'not yet',
      first.what === 'no stop'
        ? answer.line
        : `${knowingOurs(first.words, own.covers.get(markets.get(first.market ?? '') ?? ''))}${extraLine}${rest}`,
      fix,
    );
    const named = Object.fromEntries(
      why.flatMap(({ what, market }) => {
        const id = market === null ? undefined : markets.get(market);
        const price = market === null ? undefined : repairsBy.get(market)?.price;
        return what === 'no stop' && id && price && ready(id) ? [[id, text(price)] as const] : [];
      }),
    );
    return {
      ...out,
      ...(fixLoss ? { fixLoss } : {}),
      ...(fixLossCount !== undefined ? { fixLossCount } : {}),
      ...(tighten ? { tighten } : {}),
      ...(split ? { split } : {}),
      ...(Object.keys(stops).length > 0 ? { stops } : {}),
      ...(Object.keys(named).length > 0 ? { named } : {}),
    };
  };
  if (answer.is === 'not yet' && answer.why.length > 0) {
    const bare = answer.why.flatMap(({ what, market }) => (what === 'no stop' && market !== null ? [markets.get(market) ?? market] : []));
    if (bare.length === 0) return told(answer.why);
    const others = answer.why.filter(({ what }) => what !== 'no stop');
    return { ...told(answer.why), bare, ...(others.length > 0 ? { other: told(others) } : {}) };
  }
  if (answer.is !== 'go' && answer.is !== 'empty') {
    const [doubt] = answer.doubts;
    const unread = unreadOf(own, doubt);
    if (unread) return { ...say('cant tell', unread), soon: true };
    return say('cant tell', doubt?.words ?? 'I can’t see the account now.');
  }
  const waiting = [...coins.keys(), ...own.positions.map((one) => one.symbol)].find((market) => own.silent(market));
  if (waiting !== undefined) return say('cant tell', `Your last ${coinOf(waiting)} order isn’t confirmed yet.`);
  if (own.sliced === null) return say('cant tell', 'I couldn’t read whether an order is still being worked off piece by piece.');
  return { ...say('go', answer.line), covered: answer.covered === answer.rows.length };
}
