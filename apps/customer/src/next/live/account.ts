import { coinName } from '@intafaced/contracts/coin-name';
import { add, dec, decOrNull, ratio, roundScaled, str, sub, sumOf, times, ZERO, type Scaled } from '../../data/decimal';
import { closableSize, restingExits } from '../../features/trade/screen/futures/exit-figures';
import { positionValue } from '../../features/trade/screen/futures/position-figures';
import { withOwnRates } from '../../features/trade/screen/futures/own-rates';
import { adds, serverStops, type ServerStop } from '../../features/trade/risk/hurt';
import { cutRange, READ_OF } from '../../features/trade/screen/perps/account-ranges';
import { askable, venueFigures } from '../../features/home/screen/pay-yourself';
import type {
  VenueAccountSummary,
  ProtectionView,
  VenueApi,
  VenueArrival,
  VenueFill,
  VenueFundingPayment,
  VenueHistoryRange,
  VenueLending,
  VenueMarket,
  VenueOrder,
  VenuePosition,
} from '../../features/trade/venue-api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import { createVenueAccountApi, type VenueListedWithdrawal } from '../../features/protocol/venue-wallet/venue-account-api';
import { accountStanding, accountTurn, watchAccountTurns } from '../../shared/account-stands';
import type { ApiResult } from '../../shared/api';
import { atRate, coinRate } from '../base/aside';
import { coverOf, forAll, knowingOurs, type Cover } from '../base/cover';
import type { Account, Event, Fill, Guard, Live, MarketId, Order, Past, Known, Point, Position, Quote, Range, Time, Who } from '../plug';
import { exitTold, type Trade } from './figures';
import { settledOf } from './fill-result';
import { quote } from './market';
import { tradesInCents } from './money/cents';
import { LENDING_UNREAD } from './money/have';
import { HOLE, holed, isDollar } from './money/past';
import { liesApart } from './orders/aside';
import { exitsOnceIn, firedOf, orderFill, waitsToEnter, type OwedExit } from './orders/guards';
import { isVenueOrderStatus, type VenueOrderStatus } from './orders/order-status';
import { trailOf } from './orders/trail';
import { endedBy } from './orders/words';
import { evenAt, soFar, wayOutBps, type SoFar } from './orders/so-far';
import type { Standing } from './orders/engine';
import type { Risked } from './risk/margin';
import { byOrder } from './orders/record';
import { feeOfFill } from './rest/fees';
import {
  answered,
  api,
  asking,
  endedByFreeze,
  firstStep,
  listing,
  me,
  owner,
  probably,
  read,
  signIn,
  userId,
  venue,
  venueStatus,
} from './services';
import { all, derive, has, live, LOADING, map, perKey, perObject, reached, type Answer, type Get } from './store';
import { dollarFee } from './trades-of';
import { openWords } from './wallet-shut';

// ---------------------------------------------------------------- whose

/** The person and the wallet they trade with. */
export const holder = (get: Get) => `${get(userId) ?? ''}:${get(owner).address ?? ''}`;
/** Which of the accounts behind a wallet the last answers were about. Null: not known, or there is only ever one. */
export const standing = perKey((address) => ({ read: () => accountStanding(address), watch: watchAccountTurns }));
const turns = perKey((address) => ({ read: () => accountTurn(address), watch: watchAccountTurns }));
/**
 * What a person's own figures belong to. Another person, another wallet or another account behind the same one (a copy, or the one from before it,
 * whichever tab or device brought it) starts with nothing, never with these.
 */
export const whose = (get: Get) => {
  const { address } = get(owner);
  return `${holder(get)}:${address === null ? 0 : get(turns(address))}`;
};

const NO_WALLET = { missing: 'unread', why: 'Connect a wallet to see it.' } as const;
const NO_ANSWER = { missing: 'unread', why: 'Your wallet can’t be read right now.' } as const;
const SIGN_IN = { missing: 'unread', why: 'Sign in to see it.' } as const;

type Load<T> = (venue: VenueApi, owner: string, signal: AbortSignal) => Promise<ApiResult<{ value: T; asOf: string }>>;

/** One read about the person's own wallet, under the key the old desk uses for it. */
export function own<T>(key: (owner: string) => string, load: Load<T>, everyMs = VENUE_POLL_MS, retryMs = everyMs): (get: Get) => Answer<T> {
  const of = perKey((address) => read(key(address), (signal) => load(venue.read(), address, signal), everyMs, undefined, retryMs));
  return (get) => {
    const { address, unknown, shut, unread } = get(owner);
    if (address) return answered(get(of(address)));
    if (shut) return { missing: 'unread', why: openWords(shut) };
    if (unread) return NO_ANSWER;
    if (unknown) {
      const soon = get(probably);
      if (soon) get(of(soon));
      return LOADING;
    }
    return get(userId) === null ? SIGN_IN : NO_WALLET;
  };
}

const WEEK_MS = 7 * 24 * 3_600_000;
/** What happened to an account is read back to here. */
export const since = new Date(Date.now() - WEEK_MS).toISOString();

/** What this person pays, for a market whose fee the exchange tells to them alone. */
export const tierKey = (address: string): string => `next-fee-tier:${address}`;
/** It hardly changes, but while it is unread no fee of a trade is known, so after a failure it is asked again soon. */
export const tier = own(tierKey, (from, one, signal) => from.feeTier(one, signal), 300_000, 10_000);
export const feeMostKey = (address: string): string => `next-builder-fee:${address}`;
/** The most of our own fee this wallet agreed to, in hundredths of a percent: "0" when it never did. */
export const feeMost = own(feeMostKey, (from, one, signal) => from.builderFeeApproval(one, signal), 60_000);
export const referralKey = (address: string): string => `next-referral:${address}`;
/** Who brought this wallet to the exchange, and what naming somebody would change. */
export const referral = own(referralKey, (from, one, signal) => from.referral(one, signal), 300_000);
export const ownListing = derive((get): Answer<VenueMarket[]> => {
  const mine = tier(get);
  return map(answered(get(listing)), (rows) => withOwnRates(rows, has(mine) ? (mine.value.account?.perpetual ?? null) : null));
});
export const heldPositions = own<VenuePosition[]>(
  (one) => `p:${one}:true`,
  (from, one, signal) => from.positions(one, signal),
);
export const openOrders = own<VenueOrder[]>(
  (one) => `o:${one}`,
  (from, one, signal) => from.openOrders(one, signal),
);
/** Each with what its order was, which the old desk doesn't ask. The key begins as its own does, so that a new fill brings both again. */
export const readFills = own<VenueFill[]>(
  (one) => `f:${one}:origins`,
  (from, one, signal) => from.fills(one, since, signal, { origins: 'true' }),
);
export const balances = own(
  (one) => `b:${one}`,
  (from, one, signal) => from.balances(one, signal),
);
export const loanKey = (one: string): string => `next-loan:${one.toLowerCase()}`;
/** What is owed on coins. Borrow reads it under the same key. */
export const loan = own(loanKey, (from, one, signal) => from.loan(one, signal), 10_000);
const summaryThere = own(
  (one) => `perps-account-summary:${one}`,
  (from, one, signal) => from.accountSummary(one, signal),
);
/** The exchange says why money stays from its own list of stops. What our server holds is named here, for every screen that shows those sentences. */
export function keptSaid<T extends Pick<VenueAccountSummary, 'heldBack'>>(now: T, covers: () => Covers['by']): T {
  if (!now.heldBack?.some(({ what }) => what === 'trade')) return now;
  const by = covers();
  return {
    ...now,
    heldBack: now.heldBack.map((one) => ({ ...one, words: knowingOurs(one.words, one.symbol ? by.get(one.symbol) : undefined) })),
  };
}
export const summary = (get: Get): Answer<VenueAccountSummary> => map(summaryThere(get), (now) => keptSaid(now, () => covers(get).by));
const SLOW_MS = 15_000;
/**
 * What came, went and moved at the exchange. Its answer is kept for fifteen seconds for whoever asks again (`READ_FRESH_MS.heavy`), so asked every fifteen
 * a list could be the same one twice and half a minute behind. Asked this often, it never says something older than 28 seconds.
 */
export const MOVES_MS = 13_000;
const TERMS_MS = 60_000;
/** The exchange answers each of these with the whole record and counts it dear. What an account is worth now comes from other reads. */
const HISTORY_MS = 60_000;
const history = perKey((range) =>
  own(
    (one) => `perps-account-history:${one}:${range}`,
    (from, one, signal) => from.accountHistory(one, range as VenueHistoryRange, signal),
    HISTORY_MS,
    SLOW_MS,
  ),
);
export const historyOf = (get: Get, range: VenueHistoryRange) => history(range)(get);
const HOUR_MS = 3_600_000;
const fundingKey = (one: string) => `next-funding:${one}`;
type FundingRead = { value: VenueFundingPayment[]; asOf: string; pendingFrom?: string };
const readFunding = (from: VenueApi, one: string, signal: AbortSignal): Promise<ApiResult<FundingRead>> =>
  from.fundingPayments(one, since, signal);
export const funding = own<VenueFundingPayment[]>(fundingKey, readFunding, SLOW_MS);
const fundingOf = perKey((address) =>
  read<FundingRead>(fundingKey(address), (signal) => readFunding(venue.read(), address, signal), SLOW_MS, undefined, SLOW_MS),
);
/**
 * Funding is taken off the account when the hour strikes, and its rate is published some minutes later. Until then nobody knows the amount: `from` is
 * the first hour of which that is so, and `to` the last one that has struck since. Null: every amount is there. It goes with the same answer
 * that brings the payment.
 */
export function fundingPending(get: Get): { readonly from: Time; readonly to: Time } | null {
  const { address } = get(owner);
  if (address === null) return null;
  const { data, at } = get(fundingOf(address));
  const from = data?.pendingFrom ? Date.parse(data.pendingFrom) : NaN;
  return Number.isNaN(from) ? null : { from, to: from + Math.max(0, Math.floor((at - from) / HOUR_MS)) * HOUR_MS };
}
export const placed = own(
  (one) => `next-placed:${one}`,
  async (from, one, signal) => {
    const page = await from.orderHistory(one, { limit: '100' }, signal);
    return page.ok ? { ok: true, data: { value: page.data.orders, asOf: page.data.asOf } } : page;
  },
  SLOW_MS,
);
/** A list the exchange doesn't keep is an empty one: nothing of that kind can have happened there. */
export const orNone = async <T>(
  asked: Promise<ApiResult<{ value: readonly T[]; asOf: string }>>,
): Promise<ApiResult<{ value: T[]; asOf: string }>> => {
  const now = await asked;
  const none = !now.ok && /not_offered/.test(`${now.code ?? ''} ${now.message}`);
  if (none) return { ok: true, data: { value: [], asOf: new Date().toISOString() } };
  return now.ok ? { ok: true, data: { value: [...now.data.value], asOf: now.data.asOf } } : now;
};

/** Some exchanges only list deposits. Their first sighting can place a move in history but cannot time its credit. */
export type Arrival = VenueArrival & { readonly seenOnly?: true };
export const arrivals = own<Arrival[]>(
  (one) => `next-arrivals:${one}`,
  async (from, one, signal) => {
    const now = await from.arrivals(one, signal);
    if (now.ok || !/not_offered/.test(`${now.code ?? ''} ${now.message}`)) return now;
    // an exchange without that list still says which deposits it credited
    const landed = await orNone(from.deposits(one, signal));
    if (!landed.ok) return landed;
    const value = landed.data.value.flatMap((d): Arrival[] =>
      d.status === 'credited'
        ? [{ arrivalId: `deposit:${d.txHash}`, kind: 'deposit', asset: d.asset, amount: d.amount, arrivedAt: d.seenAt, seenOnly: true }]
        : [],
    );
    return { ok: true, data: { value, asOf: landed.data.asOf } };
  },
  MOVES_MS,
);
/** What the venue takes for a withdrawal, for each of the two dollars an account can hold. */
export const terms = perKey((asset) =>
  own(
    (one) => `next-withdrawal-terms:${one}:${asset}`,
    (_from, one, signal) => createVenueAccountApi(api.read()).withdrawalTerms(one, asset, signal),
    TERMS_MS,
  ),
);
export const withdrawals = own(
  (one) => `next-withdrawals:${one}`,
  (_from, one, signal) => orNone(createVenueAccountApi(api.read()).withdrawals(one, signal)),
  SLOW_MS,
);
export const deposits = own(
  (one) => `next-deposits:${one}`,
  (from, one, signal) => orNone(from.deposits(one, signal)),
  SLOW_MS,
);

// ---------------------------------------------------------------- who

export const who = live<Who>(
  (get) => get(userId) ?? '',
  (get) => {
    const { session, restoreFailed } = get(signIn);
    const at = Date.now();
    if (!session) {
      if (get(asking)) return LOADING;
      if (restoreFailed) return { missing: 'unread', why: 'We could not check whether you are signed in.' };
      return { value: { as: 'visitor', name: null, blocked: 'Sign in to trade.', ...(get(endedByFreeze) ? { ended: 'freeze' } : {}) }, at };
    }
    const own = get(me);
    const { up, closed } = get(venueStatus);
    const { address, unknown } = get(owner);
    const blocked =
      get(firstStep) === 'verify' || own?.emailVerified === false
        ? 'Confirm your email to trade.'
        : closed !== null
          ? closed
          : !up || unknown
            ? 'Still checking that you can trade.'
            : address === null
              ? 'Connect a wallet to trade.'
              : null;
    return { value: { as: 'person', name: own?.handle ?? null, blocked }, at };
  },
);

// ---------------------------------------------------------------- the account

/** What lies in the exchange's vaults: beside the account, and in none of its figures. */
export const vaults = own(
  (one) => `next-vaults:${one}`,
  async (from, one, signal) => {
    const now = await from.vaultHoldings(one, signal);
    if (now.ok)
      return {
        ok: true,
        data: {
          value: now.data.value.positions.map(({ asset, equity }) => ({ asset: coinName(asset), amount: equity })),
          asOf: now.data.asOf,
        },
      };
    return now.code?.endsWith('not_offered') ? { ok: true, data: { value: [], asOf: new Date().toISOString() } } : now;
  },
  TERMS_MS,
);
/** Each reading of who lends or owes weighs as much as ten of the balances. */
const LENDING_MS = 10_000;
const lendingRead = own<VenueLending>(
  (one) => `next-lending:${one}`,
  async (from, one, signal) => {
    const now = await from.lending(one, signal);
    if (now.ok || !/not_offered/.test(`${now.code ?? ''} ${now.message}`)) return now;
    return { ok: true, data: { value: null, asOf: new Date().toISOString() } };
  },
  LENDING_MS,
);
/** So long what one reading says stands for now. That somebody never lent or borrowed is told by a list that is given out again for a while. */
const [LENDING_STANDS_MS, NEVER_STANDS_MS] = [30_000, 60_000];
/**
 * Every coin in the account with what is lent out and owed of it, all of one moment: theirs is added up from nothing else. Null: nothing is lent or owed
 * that the balances don't count. It runs out as a whole, because an older one beside a newer balance says $700 to who has $1,200 (#19586).
 */
export function lending(get: Get): Answer<VenueLending> {
  const now = lendingRead(get);
  if (!has(now)) return now;
  const isOver = get(reached(now.at + (now.value === null ? NEVER_STANDS_MS : LENDING_STANDS_MS)));
  const there = balances(get);
  // while the whole exchange is silent nothing newer lies beside it: then all of it is of the last time, and told as that
  return isOver && !(has(there) && there.late) ? { missing: 'unread', why: LENDING_UNREAD } : now;
}
/** What the trading account is worth in dollars, open profit included. Null: the exchange gives no such figure for this kind of account. */
export const worthNow = ({ equity, whole }: Pick<VenueAccountSummary, 'equity' | 'whole'>): string | null =>
  whole === undefined ? equity : whole.known ? whole.value : null;

/** What may leave today, by the rule Money itself uses: what the venue says, or what lies free less what a withdrawal costs. */
export function withdrawable(get: Get, now: VenueAccountSummary): string | null {
  if (now.withdrawable !== undefined) return now.withdrawable;
  // In practice the balance free to buy a coin cannot answer whether the stops would hold after a withdrawal.
  const status = get(venueStatus).up;
  if (!status || status.venue?.practice === true) return null;
  // Where the account's worth isn't known, coins stand behind the futures too, and what lies free as dollars isn't what may leave.
  if (worthNow(now) === null) return null;
  const [rows, cost] = [balances(get), terms(now.asset)(get)];
  if (!has(rows) || !has(cost) || !cost.value.fee.known) return null;
  return askable(venueFigures(rows.value, now.asset), cost.value.fee.value);
}

const markIn = (one: Known<Quote>) => ('value' in one ? one.value.mark : null);
/** What one of a dollar coin trades for here. Null: nobody knows, and then nobody takes it for 1. */
export const dollarRate = (get: Get, asset: string): string | null => (asset === 'USDC' ? '1' : markIn(get(quote(`${asset}-USDC`))));
/**
 * The same three figures of every list of markets that has money of its own, and of all of them together, in dollars. Undefined: one balance is behind all of them.
 * A list that lies in another dollar coin counts at what that coin trades for here.
 */
export function listsOf(get: Get, now: VenueAccountSummary): Account['together'] {
  if (!liesApart(now) || !now.dexEquity) return undefined;
  const main = { list: '', equity: now.equity, free: now.free, marginUsed: now.usedMargin, rate: '1' };
  if (!now.dexEquity.known) return { equity: null, free: null, marginUsed: null, lists: [main] };
  const lists = [
    main,
    ...now.dexEquity.value.map(({ dex, asset, equity, usedMargin }) => {
      const own = [equity, now.freeOn?.find((one) => one.dex === dex)?.free, usedMargin].map((one) => dec(one));
      const nothing = own.every((one) => one === ZERO);
      // An empty list has nothing to convert, and the first order into it still has to know the rate.
      const rate = dollarRate(get, asset);
      const price = nothing ? '1' : rate;
      const [is, free, used] = own.map((one) => (one === null || dec(price) === null ? null : str(times(one, dec(price)!))));
      return { list: dex, equity: is!, free: free!, marginUsed: used!, rate };
    }),
  ];
  const all = (of: 'equity' | 'free' | 'marginUsed'): string | null => {
    const each = lists.map((one) => dec(one[of]));
    return each.some((one) => one === null) ? null : str(sumOf(each as Scaled[]));
  };
  return { equity: all('equity'), free: all('free'), marginUsed: all('marginUsed'), lists };
}

/** The dollar coins other than USDC that a market counts in. */
const otherDollars = perObject((rules: readonly VenueMarket[]) => [
  ...new Set(rules.flatMap((one) => (one.kind === 'perpetual' ? (dollarOf(one.symbol, one).dollar ?? []) : []))),
]);
/** What the account says of its rates, and the coin each market counts in. The rules can come after the account: until then a market of another list says neither. */
function ratesIn(get: Get, now: VenueAccountSummary, together: Account['together']) {
  const rules = orNull(get(ownListing)) ?? [];
  const coins = together || liesApart(now) ? [] : otherDollars(rules);
  const rates = {
    ...(together ? { together } : {}),
    ...(coins.length > 0 ? { rates: Object.fromEntries(coins.map((one) => [one, dollarRate(get, one)])) } : {}),
  };
  const named = new Map(rules.map((one) => [one.symbol, one]));
  return { rates, rateAt: (market: string) => coinRate(rates, { market, ...dollarOf(market, named.get(market)) }) };
}
/** What all open trades make, in dollars. Null: what one of them counts in has no known rate. One that makes nothing makes nothing at any. */
function madeBy(positions: readonly VenuePosition[], rateAt: (market: string) => string | null): string | null {
  const each = positions.map((one) => {
    const profit = dec(one.unrealisedPnl) ?? ZERO;
    return profit === ZERO ? ZERO : dec(atRate(str(profit), rateAt(one.symbol)));
  });
  return each.some((one) => one === null) ? null : str(sumOf(each as Scaled[]));
}
/** The trading account, as the venue counts it. Open profit is the sum of the positions' own figures, in dollars. */
export const account: Live<Account> = live(whose, (get) =>
  all([summary(get), heldPositions(get)], (now, positions) => {
    const [leaves, worth] = [withdrawable(get, now), worthNow(now)];
    const together = listsOf(get, now);
    const { rates, rateAt } = ratesIn(get, now, together);
    return {
      ...(now.hasPlacedOrder === undefined ? {} : { hasPlacedOrder: now.hasPlacedOrder }),
      equity: worth,
      free: now.free,
      ...(now.freeIsolated === undefined ? {} : { freeIsolated: now.freeIsolated }),
      // In dollars, like every figure here: what the exchange says of a list is in the coin that list counts in.
      ...(now.freeOn
        ? {
            freeOn: together
              ? now.freeOn.map(({ dex }) => ({ dex, free: together.lists.find((one) => one.list === dex)?.free ?? null }))
              : now.freeOn,
          }
        : {}),
      ...(now.heldAt
        ? {
            heldAt: now.heldAt.map((one) => (one.heldMore === null ? one : { ...one, heldMore: atRate(one.heldMore, rateAt(one.symbol)) })),
          }
        : {}),
      withdrawable: leaves ?? '0',
      marginUsed: now.usedMargin,
      openProfit: madeBy(positions, rateAt),
      ...rates,
      ...(leaves === null ? { unread: ['withdrawable'] as const } : {}),
    };
  }),
);

const RANGES: Record<Range, VenueHistoryRange> = {
  '1D': READ_OF['1D'],
  '1W': READ_OF['1W'],
  '1M': READ_OF['1M'],
  '3M': READ_OF['3M'],
  '1Y': READ_OF['1Y'],
  ALL: READ_OF.ALL,
};
const worthOf = perKey((range): Live<readonly Point[]> =>
  live(whose, (get) => {
    const one = historyOf(get, RANGES[range as Range]);
    if (!has(one)) return one;
    if (!one.value.accountValue.known) return { missing: 'unread', why: 'The venue does not say what the account was worth.' };
    const cut = cutRange(one.value.accountValue.value, range as Range, new Date());
    if (!cut) return { missing: 'unread', why: 'The account is not that old yet.' };
    const points = cut.map((point) => ({ t: Date.parse(point.at), v: Number(point.value) }));
    return { ...one, value: holed(points, HOLE[range as Range]) };
  }),
);
export const worth = (range: Range): Live<readonly Point[]> => worthOf(range);

// The open trades and what protects them.
// ---------------------------------------------------------------- positions and orders

const protectionsOf = async (from: VenueApi, one: string, signal: AbortSignal, restsOn?: 'engine') => {
  const now = await from.protections(one, signal, restsOn);
  return now.ok ? { ok: true as const, data: { value: now.data.protections, asOf: new Date().toISOString() } } : now;
};
/** The stops and targets that our server holds or held. */
const kept = own(
  (one) => `next-protections:${one}`,
  (from, one, signal) => protectionsOf(from, one, signal, 'engine'),
);
/**
 * The stops that were sent to the exchange, for a trade that has none there now: one that the exchange took off is told as lost. Our service reads all
 * open orders of the account for it, so nobody asks while every trade has its stop, and at once when another one stands without.
 */
const sentThere = perKey((bare) =>
  own(
    (one) => `next-stops-sent:${one}:${bare}`,
    (from, one, signal) => protectionsOf(from, one, signal),
    TERMS_MS,
    SLOW_MS,
  ),
);
const withSent = perObject((ours: readonly ProtectionView[]) => {
  let last: { readonly sent: readonly ProtectionView[]; readonly all: readonly ProtectionView[] } | null = null;
  return (sent: readonly ProtectionView[]) => {
    if (last?.sent !== sent) last = { sent, all: [...ours, ...sent.filter((one) => one.restsOn === 'venue')] };
    return last.all;
  };
});

const KINDS = { stop_loss: 'stop', take_profit: 'target' } as const;

/** The id this front uses for an order: ours when it has one, else the venue's. */
export const orderId = (one: Pick<VenueOrder, 'venueClientOrderId' | 'venueOrderId'>): string =>
  one.venueClientOrderId ?? one.venueOrderId ?? '';

/** The exchange writes an exit on the whole position, whatever its size becomes, with size 0. */
const closes = (order: VenueOrder | ServerStop, position: VenuePosition) =>
  closableSize((dec(order.remaining) ?? ZERO) > ZERO ? order : null, position);

/** Every stop and target that rests at the venue for this position, ours or placed elsewhere, and every stop our server holds, each kind with the one the price meets first in front. */
function guardsOf(position: VenuePosition, orders: readonly VenueOrder[], ours: readonly ServerStop[]): Guard[] {
  const reachedAt = (one: VenueOrder | ServerStop) => (one.trigger && dec(one.trigger.price)) ?? ZERO;
  const nearest = (role: keyof typeof KINDS) => (a: VenueOrder | ServerStop, b: VenueOrder | ServerStop) => {
    const up = (role === 'take_profit') === (position.side === 'long');
    return reachedAt(a) === reachedAt(b) ? 0 : reachedAt(a) < reachedAt(b) === up ? -1 : 1;
  };
  return (['stop_loss', 'take_profit'] as const).flatMap((role) =>
    [...restingExits(position, orders, role), ...(role === 'stop_loss' ? ours : [])].sort(nearest(role)).flatMap((one): Guard[] => {
      const trail = trailOf(one);
      return one.trigger
        ? [
            {
              orderId: orderId(one),
              kind: KINDS[role],
              trigger: one.trigger.price,
              ...(trail ? { trail } : {}),
              ...(one.type === 'limit' && 'price' in one ? { limit: one.price } : {}),
              covers: closes(one, position) ?? '0',
              state: 'armed',
              rests: 'ours' in one ? 'ours' : 'exchange',
            },
          ]
        : [];
    }),
  );
}

/**
 * By market, the time of the orders that were on the page when this page last sent one there: the exchange's own time, because this computer's clock may be
 * wrong. Until newer ones are read they say nothing about what stands there now, and a trade without a stop among them may have one.
 */
const sentAfter = new Map<string, { readonly at: number; readonly by: number }>();
export function orderSent(market: string): void {
  const seen = openOrders((one) => one.read());
  if (has(seen)) sentAfter.set(market, { at: seen.at, by: performance.now() });
}
const mayMiss = (market: string, orders: { readonly at: number }): boolean => orders.at <= (sentAfter.get(market)?.at ?? -1);
/** They are asked for as soon as the order is answered. Longer than this, and they count as orders that can't be read. */
const COME_MS = 5_000;
const comesSoon = (market: string): boolean => performance.now() - (sentAfter.get(market)?.by ?? -Infinity) < COME_MS;

const BPS = dec('10000')!;

/** Only where a trade counts in another coin than USDC. The practice exchange names none, because everything there lies in the one balance. */
export function dollarOf(symbol: string, market: Pick<VenueMarket, 'marginAccount'> | undefined): Pick<Position, 'dollar'> {
  if (!market) return symbol.includes(':') ? { dollar: null } : {};
  const coin = market.marginAccount?.known ? market.marginAccount.value.collateralAsset : 'USDC';
  return coin === 'USDC' ? {} : { dollar: coin };
}
const NONE_HELD: Answer<readonly ProtectionView[]> = { value: [], at: 0, late: false };
export function positionOf(
  one: VenuePosition,
  open: Answer<VenueOrder[]>,
  sum: SoFar | null,
  market: VenueMarket | undefined,
  leaving: Scaled | null,
  /** What our server holds (`kept`). */
  held: Answer<readonly ProtectionView[]> = NONE_HELD,
): Position {
  const orders = has(open) ? open.value : null;
  const trade: Trade = { sum, bps: leaving };
  const mark = dec(one.markPrice) ?? ZERO;
  const size = dec(one.size) ?? ZERO;
  const entry = dec(one.entryPrice) ?? ZERO;
  const profit = dec(one.unrealisedPnl) ?? ZERO;
  const lev = ratio(dec(String(one.leverageBps)) ?? ZERO, BPS) ?? ZERO;
  // The exchange rounds the average entry price. Recover the original entry value before dividing
  // by initial margin so rounding an entry after a partial fill cannot move the displayed return.
  const value = positionValue(one);
  const current = dec(value);
  const entryValue = current === null ? ZERO : one.side === 'long' ? sub(current, profit) : add(current, profit);
  const roe = size > ZERO && mark > ZERO && entry > ZERO && entryValue > ZERO && lev > ZERO ? ratio(times(profit, lev), entryValue) : null;
  const share = roe === null ? null : str(roundScaled(roe, 10));
  const liquidation = one.liquidationPrice.known ? one.liquidationPrice.value : null;
  const gap = liquidation === null ? null : sub(mark, dec(liquidation) ?? ZERO);
  const paid = sum ? { fees: sum.fees, funding: sum.funding } : null;
  const unread = [
    ...(one.liquidationPrice.known || one.liquidationPrice.none ? [] : (['liquidation'] as const)),
    ...(paid ? [] : (['paid'] as const)),
  ];
  const resting = orders ? exitTold(one, orders, 'stop_loss', trade) : null;
  const ours = orders && has(held) ? serverStops(one, held.value, restingExits(one, orders, 'stop_loss')) : [];
  // Where the exchange's own stops close all of it, they are the answer, with their price and their sums. What our server holds stands among the guards.
  const whole = !!resting && forAll(resting);
  const stop = orders && ours.length > 0 && !whole ? exitTold(one, orders, 'stop_loss', trade, ours) : resting;
  const isBehind = has(open) && !resting && mayMiss(one.symbol, open);
  const isComing = has(open) && !open.late && (isBehind ? comesSoon(one.symbol) : !whole && !has(held) && held.missing === 'loading');
  const fired = orders ? firedOf(one, orders) : null;
  const targetFired = orders ? firedOf(one, orders, 'target') : null;
  return {
    market: one.symbol,
    side: one.side,
    size: one.size,
    entry: one.entryPrice,
    mark: one.markPrice,
    value: value ?? '0',
    profit: one.unrealisedPnl,
    share,
    margin: one.margin,
    ...dollarOf(one.symbol, market),
    leverage: str(lev),
    marginMode: one.marginMode,
    liquidation,
    ...(!one.liquidationPrice.known && one.liquidationPrice.none ? { noLiquidation: true } : {}),
    ...(sum && market && trade.bps !== null ? { breakEven: evenAt(one, sum, market, trade.bps) } : {}),
    room: gap === null ? null : decOrNull(ratio(gap < ZERO ? -gap : gap, mark)),
    stop,
    target: orders ? exitTold(one, orders, 'take_profit', trade) : null,
    ...(fired ? { fired } : {}),
    ...(targetFired ? { targetFired } : {}),
    guards: orders ? guardsOf(one, orders, ours) : [],
    guardsRead:
      !has(open) || isBehind || (!whole && !has(held)) ? 'unknown' : open.late || (!whole && has(held) && held.late) ? 'old' : 'known',
    ...(isComing ? { guardsCome: true } : {}),
    paid,
    ...(sum?.parted ? { taken: sum.realised } : {}),
    openedAt: sum?.from ?? null,
    ...(sum?.ours ? { sentHere: true } : {}),
    ...(unread.length > 0 ? { unread } : {}),
  };
}

export interface Covers {
  readonly by: ReadonlyMap<MarketId, Cover>;
  /** The list of our server is still on its way, and one of them may be protected by what it says. */
  readonly coming: boolean;
}
/** What protects each open trade, the same verdict as on its own row. For whoever reads the exchange's orders alone and would call it bare. */
export const covers = (get: Get): Covers => {
  const [held, open, ours] = [heldPositions(get), openOrders(get), kept(get)];
  const by = new Map(
    (has(held) ? held.value : []).map((one): [MarketId, Cover] => [
      one.symbol,
      has(open) ? coverOf(positionOf(one, open, null, undefined, null, ours)) : { is: 'unread' },
    ]),
  );
  return { by, coming: !has(ours) && ours.missing === 'loading' && [...by.values()].some(({ is }) => is === 'unread') };
};

export const orNull = <T>(one: Answer<T>): T | null => (has(one) ? one.value : null);

/** What each open trade made or lost so far, by market. One that is missing here began before what was read. */
export const soFars: Live<ReadonlyMap<string, SoFar>> = (() => {
  let last: {
    readonly key: string;
    readonly made: unknown;
    readonly paid: unknown;
    readonly value: ReadonlyMap<string, SoFar>;
  } | null = null;
  return live(whose, (get) =>
    all([heldPositions(get), readFills(get), funding(get)], (held, made, paid) => {
      const key = held.map((one) => `${one.symbol}:${one.side}:${one.size}`).join('|');
      if (last && last.key === key && last.made === made && last.paid === paid) return last.value;
      const known = held.map((one) => [one.symbol, soFar(one, made, paid)] as const);
      const value = new Map(known.filter((one): one is readonly [string, SoFar] => one[1] !== null));
      last = { key, made, paid, value };
      return value;
    }),
  );
})();

export const positions: Live<readonly Position[]> = live(whose, (get) => {
  const held = heldPositions(get);
  const open = openOrders(get);
  const ours = kept(get);
  const sums = get(soFars);
  const rules = orNull(get(ownListing)) ?? [];
  const worth = get(account);
  const rates = 'value' in worth ? worth.value : null;
  return map(held, (rows) =>
    tradesInCents(
      rows.map((one) =>
        positionOf(
          one,
          open,
          'value' in sums ? (sums.value.get(one.symbol) ?? null) : null,
          rules.find((market) => market.symbol === one.symbol),
          leaveBps(get, one.symbol),
          ours,
        ),
      ),
      // They come to the account's open profit, which is in dollars. Where nobody knows the rate, that has no sum, and the trade keeps its own figure.
      (one) => atRate(one.profit, coinRate(rates, one)) ?? one.profit,
    ),
  );
});

// ---------------------------------------------------------------- what it could lose

/** Shared across risk (`risked`, `walk`) and coin buy/sell/stop previews (`moves/`). Stays at 2s because `standard` accounts carry live `spot`/`perps` balances here. */
export const mode = own(
  (one) => `risk-mode:${one}`,
  (from, one, signal) => from.accountMode(one, signal),
);
/** What they set for a market, which a trade there takes that a waiting order opens. The exchange counts this read dear, and it hardly ever changes: after an order it is read again. */
const SET_MS = 300_000;
const SET_MOST = 10;
const setIn = perKey((symbol) =>
  own(
    (one) => `next-market-setting:${one}:${symbol}`,
    (from, one, signal) => from.leverage(one, symbol, signal),
    SET_MS,
    TERMS_MS,
  ),
);
const settings = (get: Get, positions: readonly VenuePosition[], orders: readonly VenueOrder[]): Risked['set'] => {
  const held = new Set(positions.map((one) => one.symbol));
  const markets = [...new Set(orders.flatMap((one) => (!held.has(one.symbol) && adds(one, positions) ? [one.symbol] : [])))];
  return new Map(
    markets.slice(0, SET_MOST).flatMap((symbol) => {
      const one = orNull(setIn(symbol)(get));
      return one ? [[symbol, one] as const] : [];
    }),
  );
};
/** The account as the sums about risk need it, one for all of them. Without its positions or its orders nobody can say what is protected. */
export const risked = derive((get): Answer<Risked> => {
  const [how, now] = [orNull(mode(get)), orNull(summary(get))];
  const [ours, markets] = [orNull(kept(get)), orNull(get(ownListing))];
  const open = openOrders(get);
  // A trade that has just opened is told once its orders are read too: until then it would stand there without the stop it was sent with.
  const told = (one: VenuePosition): boolean =>
    !has(open) || !mayMiss(one.symbol, open) || restingExits(one, open.value, 'stop_loss').length > 0;
  return all([heldPositions(get), open], (held, orders) => {
    const standing = held.filter((one) => (dec(one.size) ?? ZERO) > ZERO && told(one));
    const bare = standing.filter((one) => restingExits(one, orders, 'stop_loss').length === 0).map((one) => one.symbol);
    const sent = bare.length > 0 ? orNull(sentThere(bare.sort().join())(get)) : null;
    return {
      positions: standing,
      orders,
      protections: ours && sent ? withSent(ours)(sent) : ours,
      markets,
      mode: how?.mode ?? null,
      crossAvailable: now?.crossAvailable?.known ? now.crossAvailable.value : null,
      set: settings(get, held, orders),
    };
  });
});
const everywhere = derive((get): Standing | null => {
  const [open, waits, sum] = [heldPositions(get), openOrders(get), summary(get)];
  const [held, rests] = [orNull(open), orNull(waits)];
  const at = has(open) && has(waits) && !open.late && !waits.late ? Math.min(open.at, waits.at) : null;
  const listed = orNull(get(ownListing))?.map((one) => one.symbol) ?? null;
  const nowSummary = orNull(sum);
  return held || rests ? { positions: held, orders: rests, listed, at, summary: nowSummary } : null;
});
/** What is open and what rests in every market, for a press that is about all of them. */
export const whole = (): Standing | null => everywhere.read();
/**
 * What leaving a position at the market costs this person, in hundredths of a percent: our part of it is never more than they agreed to, because a
 * way out asks for no other fee. An agreement that can't be read counts as today's, as in the review. Null: not known.
 */
export const leaveBps = (get: Get, market: string, resting = false): Scaled | null => {
  const rules = orNull(get(ownListing))?.find((one) => one.symbol === market);
  const { up } = get(venueStatus);
  if (!rules || !up) return null;
  const most = up.builder ? feeMost(get) : null;
  if (most && 'missing' in most && most.missing === 'loading') return null;
  const feeAgreed = (most && orNull(most)) ?? undefined;
  return wayOutBps({ market: resting ? { takerFeeBps: rules.makerFeeBps } : rules, status: up, feeAgreed });
};

export function orderOf(one: VenueOrder, at: number): Order {
  const market = one.type === 'market';
  const role = one.trigger && one.trigger.role in KINDS ? KINDS[one.trigger.role as keyof typeof KINDS] : null;
  const id = orderId(one);
  const trail = trailOf(one);
  return {
    id,
    ...(one.venueOrderId && one.venueOrderId !== id ? { venueId: one.venueOrderId } : {}),
    ...(one.origin === 'liquidation' ? { liquidation: one.venueClientOrderId === null ? 'venue' : 'client' } : {}),
    market: one.symbol,
    side: one.side,
    kind: one.trigger ? (role ?? 'stop') : market ? 'market' : 'limit',
    size: one.amount,
    ...(one.sentAmount === undefined ? {} : { sent: one.sentAmount }),
    filled: orderFill(one),
    price: market ? null : one.price,
    trigger: one.trigger?.price ?? null,
    ...(trail ? { trail } : {}),
    closesOnly: one.reduceOnly,
    at,
    // a trigger that may open something is an entry, whatever the venue calls it
    role: one.reduceOnly && role ? role : 'entry',
    // until its entry fills it protects nothing, also when the venue doesn't say which one that is
    ...(one.waitsForEntry ? { waitsFor: one.parentClientOrderId ?? 'its entry' } : {}),
  };
}

interface Placed {
  readonly order: VenueOrder;
  readonly placedAt: string;
  readonly endedAt?: string | undefined;
}
const timesOf = perObject((rows: readonly Placed[]) => new Map(rows.map((one) => [orderId(one.order), Date.parse(one.placedAt)])));
/** An entry whose price came and that rests at its limit since: nothing of it waits for a breakout any more, and it fills at its limit or better. */
const openOrderOf = (one: VenueOrder, at: number): Order =>
  one.trigger && !one.reduceOnly && !waitsToEnter(one) ? { ...orderOf(one, at), kind: 'limit', trigger: null } : orderOf(one, at);
/** Each open order as it came out last. It is made again only once the exchange says something else about it, or its time is another one. */
const madeOrders = new WeakMap<VenueOrder, Order>();
/** What waits, each with the time it was placed. One whose time isn't among the last placed carries the time of this read, and says so. */
export function ordersOf(rows: readonly VenueOrder[], readAt: number, last: readonly Placed[] | null): Order[] {
  const times = last ? timesOf(last) : null;
  return rows.map((one) => {
    const placedAt = times?.get(orderId(one));
    const at = placedAt ?? readAt;
    const undated = placedAt === undefined;
    const made = madeOrders.get(one);
    if (made && Object.is(made.at, at) && (made.undated === true) === undated) return made;
    const now: Order = undated ? { ...openOrderOf(one, at), undated } : openOrderOf(one, at);
    madeOrders.set(one, now);
    return now;
  });
}

/** What our service sets on an entry once it fills. Asked only while one waits for its price. */
const onceIn = own<readonly OwedExit[]>(
  (one) => `next-once-in:${one}`,
  async (from, one, signal) => {
    const now = await from.entryExits(one, signal);
    return now.ok ? { ok: true, data: { value: now.data.exits, asOf: new Date().toISOString() } } : now;
  },
);
/** The same order with the stop and the target that our service sets once it fills. */
const withExits = perObject((one: Order) =>
  perKey((exits): Order => ({ ...one, ...(JSON.parse(exits) as Pick<Order, 'stop' | 'target'>) })),
);
const exitsNamed = (one: Order, owed: readonly OwedExit[]): Order => {
  const own = exitsOnceIn(owed, one.id);
  const at = (kind: OwedExit['kind']) => own.find((exit) => exit.kind === kind)?.triggerPrice ?? null;
  return withExits(one)(JSON.stringify({ stop: at('stop_loss'), target: at('take_profit') }));
};
/** The same order with the coin its market counts in, where that isn't USDC. */
const inCoin = perObject((one: Order) => perKey((dollar): Order => ({ ...one, dollar: dollar || null })));
export const orders: Live<readonly Order[]> = live(whose, (get) => {
  const open = openOrders(get);
  const last = orNull(placed(get));
  if (!has(open)) return open;
  const waits = new Set(open.value.filter((one) => one.trigger && !one.reduceOnly).map(orderId));
  const owed = waits.size > 0 ? orNull(onceIn(get)) : null;
  const rules = new Map((orNull(get(ownListing)) ?? []).map((one) => [one.symbol, one]));
  return map(open, (rows) => {
    const made = ordersOf(rows, open.at, last).map((one) => {
      const { dollar } = dollarOf(one.market, rules.get(one.market));
      return dollar === undefined ? one : inCoin(one)(dollar ?? '');
    });
    return owed ? made.map((one) => (waits.has(one.id) ? exitsNamed(one, owed) : one)) : made;
  });
});

const ENDED: Readonly<Record<VenueOrderStatus, Past['ended'] | null>> = {
  pending: null,
  open: null,
  partially_filled: null,
  filled: 'filled',
  canceled: 'cancelled',
  rejected: 'refused',
  expired: 'expired',
};
export function endedOrder({ order, placedAt, endedAt }: Placed): Past[] {
  const at = Date.parse(placedAt);
  const ended = isVenueOrderStatus(order.status) ? ENDED[order.status] : null;
  if (!ended) return [];
  const words = order.cancelReason ?? '';
  const why = endedBy(words);
  return [{ order: orderOf(order, at), ended, words, at, ...(endedAt ? { endedAt: Date.parse(endedAt) } : {}), ...(why ? { why } : {}) }];
}
/** Of the last hundred orders placed, those that are over: `at` is when each was placed, `endedAt` when it ended, where the venue says so. */
export const past: Live<readonly Past[]> = live(whose, (get) => map(placed(get), (rows) => rows.flatMap(endedOrder)));

// ---------------------------------------------------------------- what happened

const newestFirst = <T extends { at: number }>(rows: T[]): T[] => rows.sort((a, b) => b.at - a.at);

const fillOf = perObject((one: VenueFill): Fill => {
  const adjustment = one.settlementAdjustment;
  const fee = feeOfFill(one);
  const settled = one.origin === 'liquidation' || adjustment !== undefined ? settledOf(one) : null;
  return {
    id: one.fillId,
    market: one.symbol,
    side: one.side,
    size: one.amount,
    price: one.price,
    fee,
    profit: one.realisedPnl,
    ...(one.origin === 'liquidation' ? { liquidation: true } : {}),
    ...(adjustment === undefined ? {} : { settlementAdjustment: adjustment }),
    ...(settled !== null && fee !== null ? { brings: str(sub(settled, dec(fee)!)) } : {}),
    at: Date.parse(one.filledAt),
  };
});
/** The list is read every two seconds and is nearly always the same one. A new fill makes only its own row. */
export const fillsOf = perObject((rows: readonly VenueFill[]): readonly Fill[] => newestFirst(rows.map(fillOf)));

export const fills: Live<readonly Fill[]> = live(whose, (get) => map(readFills(get), fillsOf));

const WITHDRAWAL = { pending: 'on its way', failed: 'failed' } as const;
const dollarAsset = (asset: string): boolean => isDollar(coinName(asset.trim().toUpperCase()));

export function tradeEventOf(parts: readonly [VenueFill, ...VenueFill[]]): Event {
  const made = parts.map(settledOf);
  const amount = made.every((one) => one !== null) ? sumOf(made) : null;
  // The exchange names no result for a part that only opens: its fee is all it did to the money. One that can't be read stays unknown.
  const did = parts.map((one, i) => (one.realisedPnl === null ? ZERO : made[i]!));
  const result = did.every((one) => one !== null) ? sumOf(did) : null;
  // The exchange's own figure leaves the fee out. A fee paid in another asset cannot be subtracted from dollars.
  const costs = parts.map((one) => {
    const fee = add(dec(one.venueFee) ?? ZERO, dec(one.builderFee) ?? ZERO);
    return dollarFee(one, fee) ? fee : null;
  });
  const fees = costs.every((one) => one !== null) ? sumOf(costs) : null;
  return {
    id: parts[0].fillId,
    at: Date.parse(parts.at(-1)!.filledAt),
    what: 'trade',
    words: `${parts[0].symbol} ${parts[0].origin === 'liquidation' ? 'liquidated' : parts[0].side === 'buy' ? 'bought' : 'sold'}`,
    market: parts[0].symbol,
    amount: amount === null ? null : str(amount),
    ...(result !== null && fees !== null && parts[0].symbol.endsWith('-PERP') ? { effect: str(sub(result, fees)) } : {}),
    state: 'done',
  };
}

const arrivalEvents = perObject((came: readonly VenueArrival[]) =>
  came.map((one): Event => {
    const asset = coinName(one.asset);
    const dollar = dollarAsset(one.asset);
    const verb = one.kind === 'deposit' ? 'deposited' : 'received';
    return {
      id: one.arrivalId,
      at: Date.parse(one.arrivedAt),
      what: one.kind === 'deposit' ? 'deposit' : 'transfer',
      words: dollar ? `${asset} ${verb}` : `${one.amount} ${asset} ${verb}`,
      market: null,
      amount: dollar ? one.amount : null,
      state: 'done',
    };
  }),
);
const withdrawalEvents = perObject((left: readonly VenueListedWithdrawal[]) =>
  left.map((one): Event => {
    const asset = coinName(one.asset);
    const dollar = dollarAsset(one.asset);
    return {
      id: `withdrawal:${one.nonce}`,
      at: Date.parse(one.askedAt),
      what: 'withdrawal',
      words: dollar ? `${asset} withdrawn` : `${one.amount} ${asset} withdrawn`,
      market: null,
      amount: dollar ? `-${one.amount}` : null,
      state: WITHDRAWAL[one.status as keyof typeof WITHDRAWAL] ?? 'done',
    };
  }),
);
const fundingEvents = perObject((paid: readonly VenueFundingPayment[]) =>
  paid.map((one): Event => ({
    id: one.paymentId,
    at: Date.parse(one.periodAt),
    what: 'funding',
    words: `${one.symbol} funding`,
    market: one.symbol,
    amount: one.amount,
    state: 'done',
  })),
);
/** Each trade as it came out last, by its first fill: a new fill makes only its own order again, not the ten thousand before it. */
const madeTrades = new WeakMap<VenueFill, { readonly parts: readonly VenueFill[]; readonly is: Event }>();
const tradeEvents = perObject((traded: readonly VenueFill[]) =>
  byOrder(traded).map((parts): Event => {
    const made = madeTrades.get(parts[0]);
    if (made && made.parts.length === parts.length && made.parts.every((one, i) => one === parts[i])) return made.is;
    const is = tradeEventOf(parts);
    madeTrades.set(parts[0], { parts, is });
    return is;
  }),
);

/**
 * Deposits, withdrawals, trades and funding of the last seven days, newest first. Each says only what its own read says, and is worked out again only
 * when that read says something else.
 * `Event.amount` is in quote currency (USD): non-dollar coin moves keep their exact quantity in `words` and emit `null` here.
 */
export function eventsOf(
  came: readonly VenueArrival[],
  left: readonly VenueListedWithdrawal[],
  traded: readonly VenueFill[],
  paid: readonly VenueFundingPayment[],
): Event[] {
  return newestFirst([...arrivalEvents(came), ...withdrawalEvents(left), ...tradeEvents(traded), ...fundingEvents(paid)]);
}

export const events: Live<readonly Event[]> = live(whose, (get) =>
  all([arrivals(get), withdrawals(get), readFills(get), funding(get)], eventsOf),
);
