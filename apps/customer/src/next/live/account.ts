import { add, dec, decOrNull, ratio, str, sub, sumOf, ZERO, type Scaled } from '../../data/decimal';
import { closableSize, exitOf, feeBasis, netAt, restingExits, type FeeBasis } from '../../features/trade/screen/futures/exit-figures';
import { positionValue } from '../../features/trade/screen/futures/position-figures';
import { cutRange, READ_OF } from '../../features/trade/screen/perps/account-ranges';
import { dayChangeRatio, dayPnl } from '../../features/trade/screen/perps/day-pnl';
import type {
  VenueApi,
  VenueFill,
  VenueFundingPayment,
  VenueHistoryRange,
  VenueMarket,
  VenueOrder,
  VenuePosition,
  VenueUp,
} from '../../features/trade/venue-api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import { createVenueAccountApi } from '../../features/protocol/venue-wallet/venue-account-api';
import { PAR_ASSETS } from '../../features/money/screen/standing';
import type { ApiResult } from '../../shared/api';
import type { Account, Event, Exit, Fill, Guard, Holding, Known, Live, Order, Past, Point, Position, Range, Who } from '../plug';
import { quotes } from './market';
import { answered, api, firstStep, listing, me, owner, read, signIn, userId, venue, venueStatus } from './services';
import { all, has, live, LOADING, map, perKey, type Answer, type Get } from './store';

// ---------------------------------------------------------------- whose

/** What a person's own figures belong to. Another person or another wallet starts with nothing, never with these. */
const whose = (get: Get) => `${get(userId) ?? ''}:${get(owner).address ?? ''}`;

const NO_WALLET = { missing: 'unread', why: 'Connect a wallet to see it.' } as const;
const SIGN_IN = { missing: 'unread', why: 'Sign in to see it.' } as const;

type Load<T> = (venue: VenueApi, owner: string, signal: AbortSignal) => Promise<ApiResult<{ value: T; asOf: string }>>;

/** One read about the person's own wallet, under the key the old desk uses for it. */
function own<T>(key: (owner: string) => string, load: Load<T>, everyMs = VENUE_POLL_MS): (get: Get) => Answer<T> {
  const of = perKey((address) => read(key(address), (signal) => load(venue.read(), address, signal), everyMs));
  return (get) => {
    const { address, unknown } = get(owner);
    if (address) return answered(get(of(address)));
    if (unknown) return LOADING;
    return get(userId) === null ? SIGN_IN : NO_WALLET;
  };
}

/** Coins that count as one dollar, as Money counts them. */
const PAR = PAR_ASSETS;

const WEEK_MS = 7 * 24 * 3_600_000;
const since = new Date(Date.now() - WEEK_MS).toISOString();

const heldPositions = own<VenuePosition[]>(
  (one) => `p:${one}:true`,
  (from, one, signal) => from.positions(one, signal),
);
const openOrders = own<VenueOrder[]>(
  (one) => `o:${one}`,
  (from, one, signal) => from.openOrders(one, signal),
);
const madeFills = own<VenueFill[]>(
  (one) => `f:${one}`,
  (from, one, signal) => from.fills(one, since, signal),
);
const balances = own(
  (one) => `b:${one}`,
  (from, one, signal) => from.balances(one, signal),
);
const summary = own(
  (one) => `perps-account-summary:${one}`,
  (from, one, signal) => from.accountSummary(one, signal),
);
const history = perKey((range) =>
  own(
    (one) => `perps-account-history:${one}:${range}`,
    (from, one, signal) => from.accountHistory(one, range as VenueHistoryRange, signal),
  ),
);
const historyOf = (get: Get, range: VenueHistoryRange) => history(range)(get);
const SLOW_MS = 15_000;
const funding = own<VenueFundingPayment[]>(
  (one) => `next-funding:${one}`,
  (from, one, signal) => from.fundingPayments(one, since, signal),
  SLOW_MS,
);
const placed = own(
  (one) => `next-placed:${one}`,
  async (from, one, signal) => {
    const page = await from.orderHistory(one, { limit: '100' }, signal);
    return page.ok ? { ok: true, data: { value: page.data.orders, asOf: page.data.asOf } } : page;
  },
  SLOW_MS,
);
const arrivals = own(
  (one) => `next-arrivals:${one}`,
  (from, one, signal) => from.arrivals(one, signal),
  SLOW_MS,
);
const withdrawals = own(
  (one) => `next-withdrawals:${one}`,
  (_from, one, signal) => createVenueAccountApi(api.read()).withdrawals(one, signal),
  SLOW_MS,
);
const deposits = own(
  (one) => `next-deposits:${one}`,
  (_from, one, signal) => createVenueAccountApi(api.read()).deposits(one, signal),
  SLOW_MS,
);

// ---------------------------------------------------------------- who

export const who = live<Who>(
  (get) => get(userId) ?? '',
  (get) => {
    const { session, restoring, restoreFailed } = get(signIn);
    const at = Date.now();
    if (!session) {
      if (restoring) return LOADING;
      if (restoreFailed) return { missing: 'unread', why: 'We could not check whether you are signed in.' };
      return { value: { as: 'visitor', name: null, blocked: 'Sign in to trade.' }, at };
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

/** Dollars on their way in or out of the trading account; null while either side is not known. */
function movingNow(get: Get): { in: string; out: string } | null {
  const [coming, going] = [deposits(get), withdrawals(get)];
  if (!has(coming) || !has(going)) return null;
  const total = (rows: readonly { asset: string; amount: string }[]) =>
    str(sumOf(rows.filter((one) => PAR.has(one.asset)).map((one) => dec(one.amount) ?? ZERO)));
  return {
    in: total(coming.value.filter((one) => one.status === 'confirming')),
    out: total(going.value.filter((one) => one.status === 'pending')),
  };
}

/** The trading account, as the venue counts it. Open profit is the sum of the positions' own figures. */
export const account: Live<Account> = live(whose, (get) =>
  all([summary(get), heldPositions(get)], (now, positions) => {
    const day = historyOf(get, 'day');
    const moving = movingNow(get);
    const change = has(day) ? dayPnl(day.value.pnl) : null;
    return {
      equity: now.equity,
      free: now.free,
      withdrawable: now.withdrawable ?? '0',
      marginUsed: now.usedMargin,
      openProfit: str(sumOf(positions.map((one) => dec(one.unrealisedPnl) ?? ZERO))),
      today: change === null || !has(day) ? null : { change, share: dayChangeRatio(day.value) },
      ...(moving ? { moving } : {}),
      ...(now.withdrawable === undefined ? { unread: ['withdrawable'] as const } : {}),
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
    return { ...one, value: cut.map((point) => ({ t: Date.parse(point.at), v: Number(point.value) })) };
  }),
);
export const worth = (range: Range): Live<readonly Point[]> => worthOf(range);

// ---------------------------------------------------------------- positions and orders

const KINDS = { stop_loss: 'stop', take_profit: 'target' } as const;

/** The id this front uses for an order: ours when it has one, else the venue's. */
export const orderId = (one: Pick<VenueOrder, 'venueClientOrderId' | 'venueOrderId'>): string =>
  one.venueClientOrderId ?? one.venueOrderId ?? '';

function exit(position: VenuePosition, orders: readonly VenueOrder[], role: 'stop_loss' | 'take_profit', fees: FeeBasis): Exit | null {
  // the exit we placed first; one that was placed elsewhere protects just as well
  const order = exitOf(position, orders, role) ?? restingExits(position, orders, role)[0];
  if (!order?.trigger) return null;
  const whole = closableSize(order, position) === closableSize(null, position);
  return { orderId: orderId(order), trigger: order.trigger.price, result: whole ? netAt(position, order.trigger.price, fees) : null };
}

/** Every stop and target that rests at the venue for this position, ours or placed elsewhere. */
function guardsOf(position: VenuePosition, orders: readonly VenueOrder[]): Guard[] {
  return (['stop_loss', 'take_profit'] as const).flatMap((role) =>
    restingExits(position, orders, role).flatMap((one): Guard[] =>
      one.trigger
        ? [
            {
              orderId: orderId(one),
              kind: KINDS[role],
              trigger: one.trigger.price,
              ...(one.type === 'limit' ? { limit: one.price } : {}),
              covers: closableSize(one, position) ?? '0',
              state: 'armed',
              rests: 'exchange',
            },
          ]
        : [],
    ),
  );
}

function fundingPaid(position: VenuePosition, payments: readonly VenueFundingPayment[], openedAt: number): Scaled {
  return payments
    .filter((one) => one.symbol === position.symbol && Date.parse(one.periodAt) >= openedAt)
    .reduce((sum, one) => sub(sum, dec(one.amount) ?? ZERO), ZERO);
}

function positionOf(
  one: VenuePosition,
  open: Answer<VenueOrder[]>,
  fills: readonly VenueFill[] | null,
  payments: readonly VenueFundingPayment[] | null,
  market: VenueMarket | undefined,
  up: VenueUp | null,
): Position {
  const orders = has(open) ? open.value : null;
  const fees: FeeBasis = fills && up ? feeBasis(one, fills, market, up) : { ok: false, missing: 'history' };
  const openedAt = fees.ok && fees.trade ? Date.parse(fees.trade) : null;
  const mark = dec(one.markPrice) ?? ZERO;
  const profit = dec(one.unrealisedPnl) ?? ZERO;
  const liquidation = one.liquidationPrice.known ? one.liquidationPrice.value : null;
  const gap = liquidation === null ? null : sub(mark, dec(liquidation) ?? ZERO);
  const paid =
    fees.ok && payments && openedAt !== null ? { fees: str(fees.openingFees), funding: str(fundingPaid(one, payments, openedAt)) } : null;
  const unread = [
    ...(one.liquidationPrice.known || one.liquidationPrice.none ? [] : (['liquidation'] as const)),
    ...(paid ? [] : (['paid'] as const)),
  ];
  return {
    market: one.symbol,
    side: one.side,
    size: one.size,
    entry: one.entryPrice,
    mark: one.markPrice,
    value: positionValue(one) ?? '0',
    profit: one.unrealisedPnl,
    share: decOrNull(ratio(profit, dec(one.margin) ?? ZERO)),
    margin: one.margin,
    leverage: str(ratio(dec(String(one.leverageBps)) ?? ZERO, dec('10000')!) ?? ZERO),
    marginMode: one.marginMode,
    liquidation,
    room: gap === null ? null : decOrNull(ratio(gap < ZERO ? -gap : gap, mark)),
    stop: orders ? exit(one, orders, 'stop_loss', fees) : null,
    target: orders ? exit(one, orders, 'take_profit', fees) : null,
    guards: orders ? guardsOf(one, orders) : [],
    guardsRead: !has(open) ? 'unknown' : open.late ? 'old' : 'known',
    paid,
    openedAt,
    ...(unread.length > 0 ? { unread } : {}),
  };
}

const orNull = <T>(one: Answer<T>): T | null => (has(one) ? one.value : null);

export const positions: Live<readonly Position[]> = live(whose, (get) => {
  const held = heldPositions(get);
  const open = openOrders(get);
  const made = orNull(madeFills(get));
  const paid = orNull(funding(get));
  const rules = get(listing).data?.value ?? [];
  const { up } = get(venueStatus);
  return map(held, (rows) =>
    rows.map((one) =>
      positionOf(
        one,
        open,
        made,
        paid,
        rules.find((market) => market.symbol === one.symbol),
        up,
      ),
    ),
  );
});

function orderOf(one: VenueOrder, at: number): Order {
  const market = one.type === 'market';
  const role = one.trigger && one.trigger.role in KINDS ? KINDS[one.trigger.role as keyof typeof KINDS] : null;
  return {
    id: orderId(one),
    market: one.symbol,
    side: one.side,
    kind: one.trigger ? (role ?? 'stop') : market ? 'market' : 'limit',
    size: one.amount,
    filled: one.filled,
    price: market ? null : one.price,
    trigger: one.trigger?.price ?? null,
    closesOnly: one.reduceOnly,
    at,
    // a trigger that may open something is an entry, whatever the venue calls it
    role: one.reduceOnly && role ? role : 'entry',
  };
}

export const orders: Live<readonly Order[]> = live(whose, (get) => {
  const open = openOrders(get);
  const times = new Map((orNull(placed(get)) ?? []).map((one) => [orderId(one.order), Date.parse(one.placedAt)]));
  if (!has(open)) return open;
  return map(open, (rows) =>
    rows.map((one): Order => {
      const at = times.get(orderId(one));
      return at === undefined ? { ...orderOf(one, open.at), undated: true } : orderOf(one, at);
    }),
  );
});

const ENDED = { filled: 'filled', canceled: 'cancelled', rejected: 'refused', expired: 'expired' } as const;
/** The last hundred orders that are over. The venue says when each was placed and not when it ended: `at` is the former. */
export const past: Live<readonly Past[]> = live(whose, (get) =>
  map(placed(get), (rows) =>
    rows.flatMap(({ order, placedAt }): Past[] => {
      const ended = ENDED[order.status as keyof typeof ENDED];
      const at = Date.parse(placedAt);
      return ended ? [{ order: orderOf(order, at), ended, words: order.cancelReason ?? '', at }] : [];
    }),
  ),
);

// ---------------------------------------------------------------- what happened

const newestFirst = <T extends { at: number }>(rows: T[]): T[] => rows.sort((a, b) => b.at - a.at);

export const fills: Live<readonly Fill[]> = live(whose, (get) =>
  map(madeFills(get), (rows) =>
    newestFirst(
      rows.map((one) => ({
        id: one.fillId,
        market: one.symbol,
        side: one.side,
        size: one.amount,
        price: one.price,
        fee: str(add(dec(one.venueFee) ?? ZERO, dec(one.builderFee) ?? ZERO)),
        profit: one.realisedPnl,
        at: Date.parse(one.filledAt),
      })),
    ),
  ),
);

const WITHDRAWAL = { pending: 'on its way', failed: 'failed' } as const;

/** Deposits, withdrawals, trades and funding of the last seven days, newest first. Each says only what its own read says. */
export const events: Live<readonly Event[]> = live(whose, (get) =>
  all([arrivals(get), withdrawals(get), madeFills(get), funding(get)], (came, left, traded, paid) =>
    newestFirst<Event>([
      ...came.map((one) => ({
        id: one.arrivalId,
        at: Date.parse(one.arrivedAt),
        what: one.kind === 'deposit' ? ('deposit' as const) : ('transfer' as const),
        words: `${one.asset} ${one.kind === 'deposit' ? 'deposited' : 'received'}`,
        market: null,
        amount: one.amount,
        state: 'done' as const,
      })),
      ...left.map((one) => ({
        id: `withdrawal:${one.nonce}`,
        at: Date.parse(one.askedAt),
        what: 'withdrawal' as const,
        words: `${one.asset} withdrawn`,
        market: null,
        amount: `-${one.amount}`,
        state: WITHDRAWAL[one.status as keyof typeof WITHDRAWAL] ?? ('done' as const),
      })),
      ...traded.map((one) => ({
        id: one.fillId,
        at: Date.parse(one.filledAt),
        what: 'trade' as const,
        words: `${one.symbol} ${one.side === 'buy' ? 'bought' : 'sold'}`,
        market: one.symbol,
        amount: one.realisedPnl,
        state: 'done' as const,
      })),
      ...paid.map((one) => ({
        id: one.paymentId,
        at: Date.parse(one.periodAt),
        what: 'funding' as const,
        words: `${one.symbol} funding`,
        market: one.symbol,
        amount: one.amount,
        state: 'done' as const,
      })),
    ]),
  ),
);

// ---------------------------------------------------------------- holdings

/** What lies in the trading account. The coins in the wallet itself aren't in it yet: `where` says so on every row. */
export const holdings: Live<readonly Holding[]> = live(whose, (get) => {
  const prices: Known<Readonly<Record<string, { mark: string; change24h: string | null }>>> = get(quotes);
  const priced = prices.is === 'known' || prices.is === 'old' ? prices.value : {};
  return map(balances(get), (rows) =>
    rows.map((one): Holding => {
      const market = priced[`${one.asset}-USDC`];
      const price = PAR.has(one.asset) ? '1' : (market?.mark ?? null);
      const amount = dec(one.total);
      const at = dec(price);
      return {
        asset: one.asset,
        name: null,
        amount: one.total,
        price,
        value: amount === null || at === null ? null : positionValue({ size: one.total, markPrice: price! }),
        change24h: market?.change24h ?? null,
        where: 'trading',
      };
    }),
  );
});
