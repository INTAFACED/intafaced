import { coinName } from '@intafaced/contracts/coin-name';
import { add, dec, decOrNull, ratio, roundScaled, str, sub, sumOf, times, ZERO, type Scaled } from '../../data/decimal';
import { closableSize, restingExits } from '../../features/trade/screen/futures/exit-figures';
import { positionValue } from '../../features/trade/screen/futures/position-figures';
import { withOwnRates } from '../../features/trade/screen/futures/own-rates';
import type { HurtAccount } from '../../features/trade/risk/hurt';
import { cutRange, READ_OF } from '../../features/trade/screen/perps/account-ranges';
import { askable, venueFigures } from '../../features/home/screen/pay-yourself';
import type {
  VenueAccountSummary,
  VenueApi,
  VenueArrival,
  VenueFill,
  VenueFundingPayment,
  VenueHistoryRange,
  VenueMarket,
  VenueOrder,
  VenuePosition,
  VenueUp,
} from '../../features/trade/venue-api';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';
import { createVenueAccountApi, type VenueListedWithdrawal } from '../../features/protocol/venue-wallet/venue-account-api';
import { accountStanding, accountTurn, watchAccountTurns } from '../../shared/account-stands';
import type { ApiResult } from '../../shared/api';
import type { Account, Event, Fill, Guard, Live, Order, Past, Point, Position, Range, Who } from '../plug';
import { exitTold, type Trade } from './figures';
import { createIncrementalHistory } from './incremental-history';
import { HOLE, holed, isDollar } from './money/past';
import { firedOf } from './orders/guards';
import { isVenueOrderStatus, type VenueOrderStatus } from './orders/order-status';
import { evenAt, soFar, wayOutBps, type SoFar } from './orders/so-far';
import type { Standing } from './orders/engine';
import { byOrder } from './orders/record';
import { feeOfFill } from './rest/fees';
import { answered, api, firstStep, listing, me, owner, read, signIn, userId, venue, venueStatus } from './services';
import { all, derive, has, live, LOADING, map, perKey, type Answer, type Get } from './store';
import { dollarFee } from './trades-of';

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
const SIGN_IN = { missing: 'unread', why: 'Sign in to see it.' } as const;

type Load<T> = (venue: VenueApi, owner: string, signal: AbortSignal) => Promise<ApiResult<{ value: T; asOf: string }>>;

/** One read about the person's own wallet, under the key the old desk uses for it. */
export function own<T>(key: (owner: string) => string, load: Load<T>, everyMs = VENUE_POLL_MS, retryMs = everyMs): (get: Get) => Answer<T> {
  const of = perKey((address) => read(key(address), (signal) => load(venue.read(), address, signal), everyMs, undefined, retryMs));
  return (get) => {
    const { address, unknown } = get(owner);
    if (address) return answered(get(of(address)));
    if (unknown) return LOADING;
    return get(userId) === null ? SIGN_IN : NO_WALLET;
  };
}

const WEEK_MS = 7 * 24 * 3_600_000;
/** What happened to an account is read back to here. */
export const since = new Date(Date.now() - WEEK_MS).toISOString();
const SINCE_MS = Date.parse(since);
const SLOW_MS = 15_000;
const TERMS_MS = 60_000;
/** How far back each poll asks again: slices of an order that is split over time, and the reason for a fill, come within this. */
const FILLS_OVERLAP_MS = 60_000;
/** A payment whose rate or price wasn't known yet is written later, under the hour it was for. */
const FUNDING_OVERLAP_MS = 24 * 3_600_000;
/** The whole list comes back every 10 minutes (`money/lists.ts`), and brings what was written later still. */
const WHOLE_MS = 9 * 60_000;
/** Where nobody reads the whole list, the last week does the same for itself. Later than that one, so that never both do. */
const WEEK_WHOLE_MS = 11 * 60_000;

const historyScope = {
  sourceNow: () => venue.read(),
  userId: () => userId.read(),
  venueId: () => venueStatus.read().up?.venue.id ?? null,
  turn: accountTurn,
  standing: accountStanding,
};

const fillsHistory = createIncrementalHistory<VenueFill, VenueApi>({
  ...historyScope,
  idOf: (row) => row.fillId,
  timeOf: (row) => Date.parse(row.filledAt),
  overlapMs: FILLS_OVERLAP_MS,
  fetch: (from, one, sinceIso, signal) => from.fills(one, sinceIso, signal, { origins: 'true' }),
  mergeRow: (prev, next) => (next.origin === undefined && prev.origin !== undefined ? { ...next, origin: prev.origin } : next),
});

const fundingHistory = createIncrementalHistory<VenueFundingPayment, VenueApi>({
  ...historyScope,
  idOf: (row) => row.paymentId,
  timeOf: (row) => Date.parse(row.periodAt),
  overlapMs: FUNDING_OVERLAP_MS,
  fetch: (from, one, sinceIso, signal) => from.fundingPayments(one, sinceIso, signal),
});

const week = (reuseWindowMs: number) => ({ id: 'recent' as const, floorMs: SINCE_MS, reuseWindowMs, wholeEveryMs: WEEK_WHOLE_MS });

/** Full-history fills load shared with `readFills` so Home and Desk never download fills twice (`project-state#5640`). */
export const loadAllFills = (from: VenueApi, one: string, signal: AbortSignal) =>
  fillsHistory.load(from, one, { id: 'all', floorMs: 0, reuseWindowMs: VENUE_POLL_MS, wholeEveryMs: WHOLE_MS }, signal);

/** Full-history funding load shared with `funding` so Home and Desk never download funding twice (`project-state#5640`). */
export const loadAllFunding = (from: VenueApi, one: string, signal: AbortSignal) =>
  fundingHistory.load(from, one, { id: 'all', floorMs: 0, reuseWindowMs: SLOW_MS, wholeEveryMs: WHOLE_MS }, signal);

/** Resets incremental fill and funding watermarks (e.g. when a copied account's older past finishes arriving). */
export const resetFillsAndFunding = (ownerAddress?: string): void => {
  fillsHistory.reset(ownerAddress);
  fundingHistory.reset(ownerAddress);
};

/** Resets the incremental funding watermark (e.g. when older copied funding arrives and `everyFundingKey` reloads). */
export const resetFundingHistory = (ownerAddress?: string): void => {
  fundingHistory.reset(ownerAddress);
};

/** What was kept leaves with the person: nothing of it waits in the page after they sign out, or for whoever signs in next. */
export const historyLeavesWithPerson = (): (() => void) => {
  let before = userId.read();
  return userId.watch(() => {
    const now = userId.read();
    if (now === before) return;
    before = now;
    resetFillsAndFunding();
  });
};

/** What this person pays, for a market whose fee the exchange tells to them alone. */
export const tier = own(
  (one) => `next-fee-tier:${one}`,
  (from, one, signal) => from.feeTier(one, signal),
  300_000,
);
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
  (from, one, signal) => fillsHistory.load(from, one, week(VENUE_POLL_MS), signal),
);
export const balances = own(
  (one) => `b:${one}`,
  (from, one, signal) => from.balances(one, signal),
);
export const summary = own(
  (one) => `perps-account-summary:${one}`,
  (from, one, signal) => from.accountSummary(one, signal),
);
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
export const funding = own<VenueFundingPayment[]>(
  (one) => `next-funding:${one}`,
  (from, one, signal) => fundingHistory.load(from, one, week(SLOW_MS), signal),
  SLOW_MS,
);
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

export const arrivals = own<VenueArrival[]>(
  (one) => `next-arrivals:${one}`,
  async (from, one, signal) => {
    const now = await from.arrivals(one, signal);
    if (now.ok || !/not_offered/.test(`${now.code ?? ''} ${now.message}`)) return now;
    // an exchange without that list still says which deposits it credited
    const landed = await orNone(createVenueAccountApi(api.read()).deposits(one, signal));
    if (!landed.ok) return landed;
    const value = landed.data.value.flatMap((d): VenueArrival[] =>
      d.status === 'credited'
        ? [{ arrivalId: `deposit:${d.txHash}`, kind: 'deposit', asset: d.asset, amount: d.amount, arrivedAt: d.seenAt }]
        : [],
    );
    return { ok: true, data: { value, asOf: landed.data.asOf } };
  },
  SLOW_MS,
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
  (_from, one, signal) => orNone(createVenueAccountApi(api.read()).deposits(one, signal)),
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
/** What the trading account is worth in dollars, open profit included. Null: the exchange gives no such figure for this kind of account. */
export const worthNow = ({ equity, whole }: Pick<VenueAccountSummary, 'equity' | 'whole'>): string | null =>
  whole === undefined ? equity : whole.known ? whole.value : null;

/** What may leave today, by the rule Money itself uses: what the venue says, or what lies free less what a withdrawal costs. */
export function withdrawable(get: Get, now: VenueAccountSummary): string | null {
  if (now.withdrawable !== undefined) return now.withdrawable;
  const [rows, cost] = [balances(get), terms(now.asset)(get)];
  if (!has(rows) || !has(cost) || !cost.value.fee.known) return null;
  return askable(venueFigures(rows.value, now.asset), cost.value.fee.value);
}

/** The trading account, as the venue counts it. Open profit is the sum of the positions' own figures. */
export const account: Live<Account> = live(whose, (get) =>
  all([summary(get), heldPositions(get)], (now, positions) => {
    const [leaves, worth] = [withdrawable(get, now), worthNow(now)];
    const unread = [...(worth === null ? (['equity'] as const) : []), ...(leaves === null ? (['withdrawable'] as const) : [])];
    return {
      equity: worth ?? now.equity,
      free: now.free,
      withdrawable: leaves ?? '0',
      marginUsed: now.usedMargin,
      openProfit: str(sumOf(positions.map((one) => dec(one.unrealisedPnl) ?? ZERO))),
      ...(unread.length > 0 ? { unread } : {}),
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

// ---------------------------------------------------------------- positions and orders

const KINDS = { stop_loss: 'stop', take_profit: 'target' } as const;

/** The id this front uses for an order: ours when it has one, else the venue's. */
export const orderId = (one: Pick<VenueOrder, 'venueClientOrderId' | 'venueOrderId'>): string =>
  one.venueClientOrderId ?? one.venueOrderId ?? '';

/** The exchange writes an exit on the whole position, whatever its size becomes, with size 0. */
const closes = (order: VenueOrder, position: VenuePosition) => closableSize((dec(order.remaining) ?? ZERO) > ZERO ? order : null, position);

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
              covers: closes(one, position) ?? '0',
              state: 'armed',
              rests: 'exchange',
            },
          ]
        : [],
    ),
  );
}

/**
 * By market, the time of the orders that were on the page when this page last sent one there: the exchange's own time, because this computer's clock may be
 * wrong. Until newer ones are read they say nothing about what stands there now, and a trade without a stop among them may have one.
 */
const sentAfter = new Map<string, number>();
export function orderSent(market: string): void {
  const seen = openOrders((one) => one.read());
  if (has(seen)) sentAfter.set(market, seen.at);
}
const mayMiss = (market: string, orders: { readonly at: number }): boolean => orders.at <= (sentAfter.get(market) ?? -1);

const BPS = dec('10000')!;

export function positionOf(
  one: VenuePosition,
  open: Answer<VenueOrder[]>,
  sum: SoFar | null,
  market: VenueMarket | undefined,
  up: VenueUp | null,
): Position {
  const orders = has(open) ? open.value : null;
  const trade: Trade = { sum, bps: market && up ? wayOutBps({ market, status: up }) : null };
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
  const stop = orders ? exitTold(one, orders, 'stop_loss', trade) : null;
  const fired = orders ? firedOf(one, orders) : null;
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
    leverage: str(lev),
    marginMode: one.marginMode,
    liquidation,
    ...(!one.liquidationPrice.known && one.liquidationPrice.none ? { noLiquidation: true } : {}),
    ...(sum && market && trade.bps !== null ? { breakEven: evenAt(one, sum, market, trade.bps) } : {}),
    room: gap === null ? null : decOrNull(ratio(gap < ZERO ? -gap : gap, mark)),
    stop,
    target: orders ? exitTold(one, orders, 'take_profit', trade) : null,
    ...(fired ? { fired } : {}),
    guards: orders ? guardsOf(one, orders) : [],
    guardsRead: !has(open) || (!stop && mayMiss(one.symbol, open)) ? 'unknown' : open.late ? 'old' : 'known',
    paid,
    ...(sum?.parted ? { taken: sum.realised } : {}),
    openedAt: sum?.from ?? null,
    ...(unread.length > 0 ? { unread } : {}),
  };
}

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
  const sums = get(soFars);
  const rules = orNull(get(ownListing)) ?? [];
  const { up } = get(venueStatus);
  return map(held, (rows) =>
    rows.map((one) =>
      positionOf(
        one,
        open,
        'value' in sums ? (sums.value.get(one.symbol) ?? null) : null,
        rules.find((market) => market.symbol === one.symbol),
        up,
      ),
    ),
  );
});

// ---------------------------------------------------------------- what it could lose

/** Shared across risk (`risked`, `walk`) and coin buy/sell/stop previews (`moves/`). Stays at 2s because `standard` accounts carry live `spot`/`perps` balances here. */
export const mode = own(
  (one) => `risk-mode:${one}`,
  (from, one, signal) => from.accountMode(one, signal),
);
const kept = own(
  (one) => `next-protections:${one}`,
  async (from, one, signal) => {
    const now = await from.protections(one, signal);
    return now.ok ? { ok: true, data: { value: now.data.protections, asOf: new Date().toISOString() } } : now;
  },
);
/** The account as the sums about risk need it, one for all of them. Without its positions or its orders nobody can say what is protected. */
export const risked = derive((get): Answer<HurtAccount> => {
  const [how, now] = [orNull(mode(get)), orNull(summary(get))];
  const [stops, markets] = [orNull(kept(get)), orNull(get(ownListing))];
  const open = openOrders(get);
  // A trade that has just opened is told once its orders are read too: until then it would stand there without the stop it was sent with.
  const told = (one: VenuePosition): boolean =>
    !has(open) || !mayMiss(one.symbol, open) || restingExits(one, open.value, 'stop_loss').length > 0;
  return all([heldPositions(get), open], (held, orders) => ({
    positions: held.filter((one) => (dec(one.size) ?? ZERO) > ZERO && told(one)),
    orders,
    protections: stops,
    markets,
    mode: how?.mode ?? null,
    crossAvailable: now?.crossAvailable?.known ? now.crossAvailable.value : null,
  }));
});
const everywhere = derive((get): Standing | null => {
  const [open, waits] = [heldPositions(get), openOrders(get)];
  const [held, rests] = [orNull(open), orNull(waits)];
  const at = has(open) && has(waits) && !open.late && !waits.late ? Math.min(open.at, waits.at) : null;
  const listed = orNull(get(ownListing))?.map((one) => one.symbol) ?? null;
  return held || rests ? { positions: held, orders: rests, listed, at } : null;
});
/** What is open and what rests in every market, for a press that is about all of them. */
export const whole = (): Standing | null => everywhere.read();
/** What leaving a position at the market costs, in hundredths of a percent. Null: not known. */
export const leaveBps = (get: Get, market: string): Scaled | null => {
  const rules = orNull(get(ownListing))?.find((one) => one.symbol === market);
  const { up } = get(venueStatus);
  return rules && up ? wayOutBps({ market: rules, status: up }) : null;
};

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
    // until its entry fills it protects nothing, also when the venue doesn't say which one that is
    ...(one.waitsForEntry ? { waitsFor: one.parentClientOrderId ?? 'its entry' } : {}),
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

const ENDED: Readonly<Record<VenueOrderStatus, Past['ended'] | null>> = {
  pending: null,
  open: null,
  partially_filled: null,
  filled: 'filled',
  canceled: 'cancelled',
  rejected: 'refused',
  expired: 'expired',
};
/** The last hundred orders that are over. The venue says when each was placed and not when it ended: `at` is the former. */
export const past: Live<readonly Past[]> = live(whose, (get) =>
  map(placed(get), (rows) =>
    rows.flatMap(({ order, placedAt }): Past[] => {
      const ended = isVenueOrderStatus(order.status) ? ENDED[order.status] : null;
      const at = Date.parse(placedAt);
      return ended ? [{ order: orderOf(order, at), ended, words: order.cancelReason ?? '', at }] : [];
    }),
  ),
);

// ---------------------------------------------------------------- what happened

const newestFirst = <T extends { at: number }>(rows: T[]): T[] => rows.sort((a, b) => b.at - a.at);

export const fills: Live<readonly Fill[]> = live(whose, (get) =>
  map(readFills(get), (rows) =>
    newestFirst(
      rows.map((one) => ({
        id: one.fillId,
        market: one.symbol,
        side: one.side,
        size: one.amount,
        price: one.price,
        fee: feeOfFill(one),
        profit: one.realisedPnl,
        at: Date.parse(one.filledAt),
      })),
    ),
  ),
);

const WITHDRAWAL = { pending: 'on its way', failed: 'failed' } as const;
const dollarAsset = (asset: string): boolean => isDollar(coinName(asset.trim().toUpperCase()));

export function tradeEventOf(parts: readonly [VenueFill, ...VenueFill[]]): Event {
  const made = parts.map((one) => dec(one.realisedPnl));
  const amount = made.every((one) => one !== null) ? sumOf(made) : null;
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
    words: `${parts[0].symbol} ${parts[0].side === 'buy' ? 'bought' : 'sold'}`,
    market: parts[0].symbol,
    amount: amount === null ? null : str(amount),
    ...(amount !== null && fees !== null && parts[0].symbol.endsWith('-PERP') ? { effect: str(sub(amount, fees)) } : {}),
    state: 'done',
  };
}

/**
 * Deposits, withdrawals, trades and funding of the last seven days, newest first. Each says only what its own read says.
 * `Event.amount` is in quote currency (USD): non-dollar coin moves keep their exact quantity in `words` and emit `null` here.
 */
export function eventsOf(
  came: readonly VenueArrival[],
  left: readonly VenueListedWithdrawal[],
  traded: readonly VenueFill[],
  paid: readonly VenueFundingPayment[],
): Event[] {
  return newestFirst<Event>([
    ...came.map((one) => {
      const asset = coinName(one.asset);
      const dollar = dollarAsset(one.asset);
      const verb = one.kind === 'deposit' ? 'deposited' : 'received';
      return {
        id: one.arrivalId,
        at: Date.parse(one.arrivedAt),
        what: one.kind === 'deposit' ? ('deposit' as const) : ('transfer' as const),
        words: dollar ? `${asset} ${verb}` : `${one.amount} ${asset} ${verb}`,
        market: null,
        amount: dollar ? one.amount : null,
        state: 'done' as const,
      };
    }),
    ...left.map((one) => {
      const asset = coinName(one.asset);
      const dollar = dollarAsset(one.asset);
      return {
        id: `withdrawal:${one.nonce}`,
        at: Date.parse(one.askedAt),
        what: 'withdrawal' as const,
        words: dollar ? `${asset} withdrawn` : `${one.amount} ${asset} withdrawn`,
        market: null,
        amount: dollar ? `-${one.amount}` : null,
        state: WITHDRAWAL[one.status as keyof typeof WITHDRAWAL] ?? ('done' as const),
      };
    }),
    ...byOrder(traded).map(tradeEventOf),
    ...paid.map((one) => ({
      id: one.paymentId,
      at: Date.parse(one.periodAt),
      what: 'funding' as const,
      words: `${one.symbol} funding`,
      market: one.symbol,
      amount: one.amount,
      state: 'done' as const,
    })),
  ]);
}

export const events: Live<readonly Event[]> = live(whose, (get) =>
  all([arrivals(get), withdrawals(get), readFills(get), funding(get)], eventsOf),
);
