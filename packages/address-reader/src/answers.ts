import { mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { arr, int, obj, ordersMayLack, str, type Json } from '@intafaced/venue-hyperliquid/wire-json';
import { readAddress } from './door.js';
import type {
  RealAccount,
  RealCoin,
  RealCoins,
  RealFill,
  RealFunding,
  RealLeverage,
  RealList,
  RealLoan,
  RealMarginMove,
  RealMoney,
  RealMove,
  RealOrder,
  RealPastOrder,
  RealRecord,
  RealPosition,
  RealRole,
  RealSubAccount,
  RealSlicedOrder,
  RealTotal,
} from './types.js';

type Answer = Json | undefined;

/** External: some figures have more decimals than our amounts hold. They are cut there, 18 places behind the point. */
export function amountOf(value: Answer, what: string): Amount {
  const [, kept] = /^(-?\d+(?:\.\d{1,18})?)\d*$/.exec(str(value, what)) ?? [];
  if (kept === undefined) throw new Error(`venue answer: ${what} is not an amount`);
  return parseAmount(kept);
}

const sideOf = (value: Answer): 'buy' | 'sell' => {
  if (value === 'B') return 'buy';
  if (value === 'A') return 'sell';
  throw new Error('venue answer: an order has no side');
};

export function leverageOf(raw: Answer): RealLeverage {
  const { type, value } = obj(raw, 'a leverage');
  if (type !== 'isolated' && type !== 'cross') throw new Error('venue answer: a leverage has no kind of margin');
  return { leverage: int(value, 'a leverage'), isolated: type === 'isolated' };
}

/** A market and the leverage set there. Null: nothing here can use it, and a copy goes on without. */
export function leverageSet(data: Json): [string, RealLeverage] | null {
  try {
    const { coin, leverage } = obj(data, 'a leverage');
    return [str(coin, 'a market’s name'), leverageOf(leverage)];
  } catch {
    return null;
  }
}

function positionOf(raw: Answer): RealPosition {
  const position = obj(obj(raw, 'an open position').position, 'a position');
  const size = amountOf(position.szi, 'a position’s size');
  const value = amountOf(position.positionValue, 'a position’s value');
  return {
    coin: str(position.coin, 'a position’s market'),
    size,
    value: size < ZERO !== value < ZERO ? -value : value,
    profit: amountOf(position.unrealizedPnl, 'an open profit'),
    ...(position.entryPx != null && { entry: amountOf(position.entryPx, 'an entry price') }),
    ...(position.liquidationPx !== undefined && {
      liquidation: position.liquidationPx === null ? null : amountOf(position.liquidationPx, 'a liquidation price'),
    }),
    margin: amountOf(position.marginUsed, 'a position’s margin'),
    ...leverageOf(position.leverage),
  };
}

export interface Places {
  readonly atMs: number;
  readonly lists: readonly Omit<RealList, 'token'>[];
}

/** The exchange tells of every list it has, whether the account ever used it or not. */
export const isUsed = ({ worth, positions }: Pick<RealList, 'worth' | 'positions'>): boolean => worth !== ZERO || positions.length > 0;

export function stateOf(data: Json): { readonly atMs: number; readonly worth: Amount; readonly positions: readonly RealPosition[] } {
  const place = obj(data, 'the state of a list');
  return {
    atMs: int(place.time, 'the time of a list'),
    worth: amountOf(obj(place.marginSummary, 'a margin summary').accountValue, 'the money of a list'),
    positions: arr(place.assetPositions, 'open positions')
      .map(positionOf)
      .filter(({ size }) => size !== ZERO),
  };
}

export function placesOf(data: Json): Places {
  let atMs = Number.MAX_SAFE_INTEGER;
  const lists = arr(obj(data, 'an account').clearinghouseStates, 'the lists of an account').map((row) => {
    const [list, state] = arr(row, 'a list of an account');
    const place = obj(state, 'the state of a list');
    atMs = Math.min(atMs, int(place.time, 'the time of a list'));
    return {
      list: str(list, 'a list’s name'),
      worth: amountOf(obj(place.marginSummary, 'a margin summary').accountValue, 'the money of a list'),
      positions: arr(place.assetPositions, 'open positions')
        .map(positionOf)
        .filter(({ size }) => size !== ZERO),
    };
  });
  if (lists.length === 0) throw new Error('venue answer: an account has no market list');
  return { atMs, lists };
}

/**
 * External: one side of a prediction market is bought and held like a coin, though its balance has no number (the exchange's page on asset ids,
 * read 25 Dec 2026). Its pair is called `#14881`, its token `+14881`, and the number it has in an order is this one more.
 */
const PREDICTIONS = 100_000_000;
export const predictionOf = (name: string): number | null => {
  const [, side] = /^[#+](\d{1,12})$/.exec(name) ?? [];
  return side === undefined ? null : PREDICTIONS + Number(side);
};

const balancesOf = (raw: Answer): RealCoin[] =>
  arr(raw, 'the coins')
    .map((item) => {
      const coin = obj(item, 'a coin');
      const name = str(coin.coin, 'a coin’s name');
      return {
        token: coin.token == null ? predictionOf(name) : int(coin.token, 'a coin’s number'),
        name,
        total: amountOf(coin.total, 'a coin’s amount'),
      };
    })
    .filter(({ total }) => total !== ZERO);

export const coinsOf = (data: Json): RealCoin[] => balancesOf(obj(obj(data, 'the coins').spotState, 'the coins').balances);
export const spotOf = (data: Json): RealCoin[] => balancesOf(obj(data, 'the coins').balances);

/** External: what an account lent and owes stands in an answer of its own, by the number of the token, both with their interest (`value`). */
export const loansOf = (data: Json): RealLoan[] =>
  arr(obj(data, 'the loans').tokenToState, 'the loans').flatMap((row) => {
    const [token, raw] = arr(row, 'a loan');
    const loan = obj(raw, 'a loan');
    const side = (of: 'supply' | 'borrow') => amountOf(obj(loan[of], 'a loan').value, 'what is lent or owed');
    const total = side('supply') - side('borrow');
    return total === ZERO ? [] : [{ token: int(token, 'the token of a loan'), total }];
  });

type Kind = Pick<RealOrder, 'kind' | 'limit'>;
/** External: the exchange's words for orders that wait for a price. Its page on order types names the last two, its answers the four before. */
const WAKING: ReadonlyMap<Answer, Kind> = new Map([
  ['Stop Market', { kind: 'stop', limit: false }],
  ['Stop Limit', { kind: 'stop', limit: true }],
  ['Take Profit Market', { kind: 'target', limit: false }],
  ['Take Profit Limit', { kind: 'target', limit: true }],
  ['Take Market', { kind: 'target', limit: false }],
  ['Take Limit', { kind: 'target', limit: true }],
]);
const UNKNOWN: Kind = { kind: 'unknown', limit: false };

type Fields = { readonly [key: string]: Json };
const orderNumber = (order: Fields): string => String(int(order.oid, 'an order’s number'));

function orderOf(order: Fields, behind: string | null): RealOrder {
  const wakes = order.isTrigger === true;
  const kind = wakes ? WAKING.get(order.orderType) : order.orderType === 'Limit' ? { kind: 'limit' as const, limit: true } : undefined;
  return {
    id: orderNumber(order),
    coin: str(order.coin, 'an order’s market'),
    side: sideOf(order.side),
    ...(kind ?? UNKNOWN),
    price: amountOf(order.limitPx, 'an order’s price'),
    trigger: wakes ? amountOf(order.triggerPx, 'a trigger price') : null,
    size: amountOf(order.sz, 'an order’s size'),
    wholePosition: order.isPositionTpsl === true,
    closesOnly: order.reduceOnly === true || order.isPositionTpsl === true,
    placedAtMs: int(order.timestamp, 'an order’s time'),
    behind,
  };
}

export const ordersOf = (data: Json): RealOrder[] => eachOnce(arr(obj(data, 'open orders').orders, 'the open orders'), orderOf);

/** Entries with the exits that hang on them, each once: the exchange writes an exit inside its entry, or beside it. */
function eachOnce<T>(rows: readonly Json[], one: (order: Fields, behind: string | null) => T): T[] {
  const found = new Map<string, T>();
  const read = (raw: Json, behind: string | null): void => {
    const order = obj(raw, 'an open order');
    const id = orderNumber(order);
    if (behind !== null || !found.has(id)) found.set(id, one(order, behind));
    for (const child of arr(order.children ?? [], 'the exits of an order')) read(child, id);
  };
  for (const raw of rows) read(raw, null);
  return [...found.values()];
}

/** Whether the stream may have left orders out. An exit inside its entry is no entry. */
export const ordersCut = (data: Json): boolean => ordersMayLack(arr(obj(data, 'open orders').orders, 'the open orders').length);

/** External: the stream sends pairs of a number and an order. */
export const slicedOf = (data: Json): RealSlicedOrder[] =>
  arr(obj(data, 'sliced orders').states, 'the sliced orders').map((raw) => {
    const order = obj(Array.isArray(raw) ? raw[1] : raw, 'a sliced order');
    const left = amountOf(order.sz, 'a sliced order’s size') - amountOf(order.executedSz, 'what a sliced order has done');
    return { coin: str(order.coin, 'a sliced order’s market'), side: sideOf(order.side), left };
  });

/** External: what the exchange writes in the place of a trigger once it was reached. Such a line has lost the trigger, and its time is the one it was reached at. */
const hasFired = (order: Fields): boolean => order.triggerCondition === 'Triggered';
const sentOf = (order: Fields): Amount => amountOf(order.origSz, 'the size an order was sent with');

/** The orders that stand right now, asked and not listened to. */
export const standingOf = (data: Json): RealPastOrder[] =>
  eachOnce(arr(data, 'the open orders'), (order, behind) => ({
    ...orderOf(order, behind),
    // One whose trigger was reached and that still waits in the book is a limit order.
    ...(hasFired(order) && WAKING.get(order.orderType)?.limit ? { kind: 'limit' as const, limit: true } : {}),
    sent: sentOf(order),
    firedAtMs: hasFired(order) ? int(order.timestamp, 'an order’s time') : null,
    endedAtMs: null,
  }));

/** External: the two words for an order that still stands. Each other one says how it ended (`filled`, `canceled`, `reduceOnlyCanceled`, `perpMarginRejected`). */
const STANDS: ReadonlySet<string> = new Set(['open', 'triggered']);

/**
 * What the exchange still tells of an account's orders, each once. External, read from 14 public accounts on 27 Dec 2026: it lists every change of
 * an order as a line of its own, the newest first. Its last line says how it ended. Its trigger and the time it was placed stand only in the lines
 * from before the trigger was reached. An exit is tied to its entry by the entry's `children`, whose first line names itself there.
 * `fromMs`: from here on no change is missing. A list with fewer than 2,000 lines isn't whole either: one with 1,869 began 27 minutes back, and
 * 1,988 trades of that account were older. So how long it is says nothing, and how far back it goes is all that counts.
 */
export function pastOrdersOf(data: Json): { readonly fromMs: number | null; readonly lines: RealPastOrder[] } {
  const lines = arr(data, 'the past orders').map((raw) => {
    const line = obj(raw, 'a past order');
    const word = str(line.status, 'how an order stands');
    return { order: obj(line.order, 'a past order'), word, atMs: int(line.statusTimestamp, 'when an order changed') };
  });
  const byId = new Map<string, (typeof lines)[number][]>();
  const entryOf = new Map<string, string>();
  for (const line of lines) {
    const id = orderNumber(line.order);
    byId.set(id, [...(byId.get(id) ?? []), line]);
    for (const child of arr(line.order.children ?? [], 'the exits of an order')) {
      const exit = orderNumber(obj(child, 'an exit'));
      if (exit !== id) entryOf.set(exit, id);
    }
  }
  const orders = [...byId].flatMap(([id, told]) => {
    const last = told.reduce((a, b) => (b.atMs > a.atMs || (b.atMs === a.atMs && STANDS.has(a.word) && !STANDS.has(b.word)) ? b : a));
    const placed = told.find(({ order }) => order.isTrigger === true) ?? last;
    const fired = told.find(({ word }) => word === 'triggered')?.atMs ?? null;
    return [
      {
        ...orderOf(placed.order, entryOf.get(id) ?? null),
        size: amountOf(last.order.sz, 'an order’s size'),
        sent: sentOf(placed.order),
        firedAtMs: fired ?? (hasFired(last.order) ? int(last.order.timestamp, 'an order’s time') : null),
        endedAtMs: STANDS.has(last.word) ? null : last.atMs,
      },
    ];
  });
  return { fromMs: lines.length === 0 ? null : Math.min(...lines.map(({ atMs }) => atMs)) + 1, lines: orders };
}

/** External: the exchange's words for how an account keeps its money. */
const MONEY: ReadonlyMap<string, RealMoney> = new Map([
  ['default', 'by list'],
  ['disabled', 'by list'],
  ['dexAbstraction', 'by list'],
  ['unifiedAccount', 'together'],
  ['portfolioMargin', 'with loans'],
]);

/** The same word on the live line. Null: it doesn't say, and has to be asked. */
export function moneySaid(data: Json): RealMoney | null {
  const { abstraction = null } = obj(obj(data, 'an account').userState, 'an account');
  return abstraction === null ? null : moneyOf(abstraction);
}

export function moneyOf(data: Json): RealMoney {
  const money = MONEY.get(str(data, 'how an account keeps its money'));
  if (!money) throw new Error('venue answer: an account keeps its money in a way that is not known here');
  return money;
}

const ROLES = new Map<Json | undefined, 'sub-account' | 'vault' | 'never used'>([
  ['subAccount', 'sub-account'],
  ['vault', 'vault'],
  ['missing', 'never used'],
]);
/** External: an address without an account, and a key that only trades for one. All other kinds hold money of their own. */
export function roleOf(data: Json): RealRole {
  const { role, data: more } = obj(data, 'a role');
  if (role === 'agent') return { is: 'trading key', of: addressIn(obj(more, 'a role').user) };
  return { is: ROLES.get(role) ?? 'account' };
}

export const subAccountsOf = (data: Json): readonly RealSubAccount[] =>
  data === null
    ? []
    : arr(data, 'the sub-accounts').map((raw) => {
        const { name, subAccountUser } = obj(raw, 'a sub-account');
        return { name: str(name, 'a name'), address: addressIn(subAccountUser) };
      });

/**
 * Which of those hold any money, the one with the most of it first. It is what lies in their futures and their dollars together: good for the order in
 * which somebody looks at them, and no figure to show.
 */
export const fundedOf = (data: Json): readonly string[] =>
  data === null
    ? []
    : arr(data, 'the sub-accounts')
        .map((raw) => {
          const { subAccountUser, clearinghouseState, spotState } = obj(raw, 'a sub-account');
          const futures = amountOf(obj(obj(clearinghouseState, 'a sub-account').marginSummary, 'its money').accountValue, 'its money');
          const dollars = arr(obj(spotState, 'a sub-account').balances, 'its coins')
            .map((coin) => obj(coin, 'a coin'))
            .filter(({ token }) => token === 0)
            .reduce((all, { total }) => all + amountOf(total, 'its dollars'), ZERO);
          return { address: addressIn(subAccountUser), money: futures + dollars };
        })
        .filter(({ money }) => money > ZERO)
        .sort((a, b) => (a.money > b.money ? -1 : 1))
        .map(({ address }) => address);

function addressIn(value: Json | undefined): string {
  const address = readAddress(value);
  if (address === null) throw new Error('venue answer: an address is none');
  return address;
}

/** What the account traded on each of the last days: "2026-12-10". */
export const volumeOf = (data: Json): ReadonlyMap<string, Amount> =>
  new Map(
    arr(obj(data, 'the fees').dailyUserVlm, 'the traded days').map((raw) => {
      const day = obj(raw, 'a traded day');
      const { userCross, userAdd } = day;
      return [str(day.date, 'a day'), amountOf(userCross, 'what was taken') + amountOf(userAdd, 'what was given')];
    }),
  );

function totalOf(data: Json): RealTotal {
  const spans = arr(data, 'the portfolio').map((row) => arr(row, 'a time of the portfolio'));
  const last = (span: string, of: 'accountValueHistory' | 'pnlHistory'): Amount => {
    const drawn = arr(obj(spans.find(([name]) => name === span)?.[1], 'a time of the portfolio')[of], 'the worth over time');
    return drawn.length === 0 ? ZERO : amountOf(arr(drawn.at(-1), 'the worth now')[1], 'the worth now');
  };
  return { worth: last('day', 'accountValueHistory'), futures: last('perpAllTime', 'pnlHistory') };
}

/**
 * Fills returned oldest-first. `userFills` / `userTwapSliceFills` arrive newest-first and are reversed;
 * `userFillsByTime` / `userTwapSliceFillsByTime` already arrive oldest-first and keep their upstream order.
 * `address`: whose they are. The other side of somebody's liquidation carries the same mark, with the name of who was liquidated.
 */
export const fillsOf = (data: Json, address: string, order: 'newest-first' | 'oldest-first' = 'newest-first'): RealFill[] => {
  const rows = arr(data, 'the fills').map((raw) => {
    const line = obj(raw, 'a fill');
    const fill = line.fill === undefined ? line : obj(line.fill, 'a fill');
    const opens = str(fill.dir, 'what a fill did').startsWith('Open');
    const forced = fill.liquidation == null ? null : obj(fill.liquidation, 'a fill’s liquidation').liquidatedUser;
    return {
      id: String(int(fill.tid, 'a fill’s number')),
      orderId: String(int(fill.oid, 'the number of a fill’s order')),
      coin: str(fill.coin, 'a fill’s market'),
      side: sideOf(fill.side),
      price: amountOf(fill.px, 'a fill’s price'),
      size: amountOf(fill.sz, 'a fill’s size'),
      before: amountOf(fill.startPosition, 'what was held before a fill'),
      made: opens ? null : amountOf(fill.closedPnl, 'what a fill made'),
      taker: fill.crossed === true,
      fee: amountOf(fill.fee, 'a fill’s fee'),
      feeCoin: str(fill.feeToken, 'what a fee was paid in'),
      liquidates:
        fill.liquidation != null && (forced === undefined || str(forced, 'who was liquidated').toLowerCase() === address.toLowerCase()),
      atMs: int(fill.time, 'a fill’s time'),
    };
  });
  return order === 'newest-first' ? rows.reverse() : rows;
};

export const fundingOf = (data: Json): RealFunding[] =>
  arr(data, 'the funding').map((raw) => {
    const { time, delta } = obj(raw, 'a funding');
    const paid = obj(delta, 'a funding');
    const samples = typeof paid.nSamples === 'number' && Number.isInteger(paid.nSamples) && paid.nSamples > 0 ? paid.nSamples : undefined;
    return {
      coin: str(paid.coin, 'a funding’s market'),
      size: amountOf(paid.szi, 'a funding’s position'),
      rate: amountOf(paid.fundingRate, 'a funding rate'),
      amount: amountOf(paid.usdc, 'a funding’s amount'),
      atMs: int(time, 'a funding’s time'),
      ...(samples === undefined ? {} : { samples }),
    };
  });

const SPANS = ['day', 'week', 'month', 'allTime'] as const;
const FUTURES_SPANS = ['perpDay', 'perpWeek', 'perpMonth', 'perpAllTime'] as const;
/** The exchange draws four times over, the shorter the finer, and each ends now. So each one fills in what the finer ones before it don't reach. */
export function recordOf(data: Json): RealRecord {
  const drawn = new Map(arr(data, 'the portfolio').map((row) => [str(arr(row, 'a time')[0], 'a time'), arr(row, 'a time')[1]] as const));
  const line = (raw: Answer): (readonly [number, Amount])[] =>
    arr(raw, 'the worth over time').map((point) => {
      const [atMs, value] = arr(point, 'the worth then');
      return [int(atMs, 'a time'), amountOf(value, 'the worth then')];
    });
  /**
   * A longer time has fewer points in it, so it tells only what is older than the shorter one. The longest begins with the account's own first
   * day. A shorter one begins with an empty point where its time does, thirty days ago also for an account that is there since yesterday.
   */
  const over = <T extends { readonly atMs: number }>(names: readonly string[], one: (span: Answer) => T[]): T[] => {
    const spans = names.map((name) => one(drawn.get(name)));
    const begins = spans.at(-1)?.[0]?.atMs ?? 0;
    return spans.reduce<T[]>((all, span) => {
      const from = all[0]?.atMs ?? Number.POSITIVE_INFINITY;
      return [...span.filter(({ atMs }) => atMs < from && atMs >= begins), ...all];
    }, []);
  };
  const madeIn = (span: Answer) => {
    const made = line(obj(span, 'a time of the portfolio').pnlHistory);
    const now = made.at(-1)?.[1] ?? ZERO;
    return made.map(([atMs, so]) => ({ atMs, made: so - now }));
  };
  const worthIn = (span: Answer) => line(obj(span, 'a time of the portfolio').accountValueHistory);
  return {
    now: totalOf(data),
    points: over(SPANS, (span) => {
      const made = new Map(madeIn(span).map((one) => [one.atMs, one.made]));
      return worthIn(span).flatMap(([atMs, worth]) => {
        const so = made.get(atMs);
        return so === undefined ? [] : [{ atMs, worth, made: so }];
      });
    }),
    futures: over(FUTURES_SPANS, (span) => {
      const there = new Map(worthIn(span));
      return madeIn(span).map((one) => {
        const worth = there.get(one.atMs);
        return worth === undefined ? one : { ...one, worth };
      });
    }),
  };
}

export interface MoveRow {
  readonly atMs: number;
  readonly move: RealMove | 'nothing' | null;
}
/**
 * Moves that change nothing here: between the two parts of one account, or told by the trades already. What `reserveRequestWeight` costs is in
 * the exchange's own `pnlHistory` already, of the whole account and of its `perp*` spans, like `vaultLeaderCommission`: no money left from outside it.
 */
const NO_MOVE: ReadonlySet<string> = new Set(['accountClassTransfer', 'liquidation', 'vaultLeaderCommission', 'reserveRequestWeight']);

/**
 * What came and left without a trade, as the exchange lists it: `address` stands at one end of each. A kind that isn't known here is told as
 * null, so that nobody takes the list for whole. What each kind costs and brings stands in the adapter (`venue-hyperliquid/src/reads.ts`), and
 * that together they are every jump in the exchange's own record was seen on real accounts (24 Dec 2026).
 */
export function movesOf(data: Json, address: string): MoveRow[] {
  const seen = new Map<string, number>();
  return arr(data, 'the moves').map((raw) => {
    const row = obj(raw, 'a move');
    const atMs = int(row.time, 'a move’s time');
    const d = obj(row.delta, 'a move');
    const what = str(d.type, 'a move’s kind');
    const hash = str(row.hash, 'a move’s number').toLowerCase();
    const n = seen.get(hash) ?? 0;
    seen.set(hash, n + 1);
    const id = n === 0 ? hash : `${hash}/${n}`;
    const sum = (field: string): Amount => (typeof d[field] === 'string' ? amountOf(d[field], `a move’s ${field}`) : ZERO);
    const dollars = (kind: RealMove['what'], amount: Amount, more: Partial<RealMove> = {}): MoveRow => {
      const fee = more.fee ?? ZERO;
      return {
        atMs,
        move: { id, what: kind, coin: 'USDC', amount, fee, feeCoin: 'USDC', worth: amount - fee, other: null, atMs, ...more },
      };
    };
    const nothing: MoveRow = { atMs, move: 'nothing' };
    const unknown: MoveRow = { atMs, move: null };
    if (NO_MOVE.has(what) || (what === 'spotGenesis' && sum('amount') === ZERO)) return nothing;
    if (what === 'deposit') return dollars('deposit', sum('usdc'));
    if (what === 'withdraw') return dollars('withdrawal', -sum('usdc'), { fee: sum('fee') });
    if (what === 'cStakingTransfer') {
      const amount = d.isDeposit === true ? -sum('amount') : sum('amount');
      return dollars('staking', amount, { coin: str(d.token, 'a move’s coin'), worth: ZERO });
    }
    if (what === 'vaultCreate' || what === 'vaultDeposit') {
      // A vault lists what its followers put in, too: that is no move of its own money.
      const vault = readAddress(d.vault);
      return vault === address
        ? unknown
        : dollars('vault', -sum('usdc'), { fee: what === 'vaultCreate' ? sum('fee') : ZERO, worth: ZERO, other: vault });
    }
    if (what === 'vaultWithdraw' || what === 'vaultDistribution') {
      const vault = readAddress(d.vault);
      if (vault === address) return unknown;
      return dollars('vault', sum(what === 'vaultWithdraw' ? 'netWithdrawnUsd' : 'usdc'), { worth: ZERO, other: vault });
    }
    const [from, to] = [readAddress(d.user), readAddress(d.destination)];
    if (from === null || to === null) return unknown;
    if (from === to) return nothing;
    const left = from === address;
    const other = left ? to : from;
    if (what === 'subAccountTransfer') return dollars('sub_account', left ? -sum('usdc') : sum('usdc'), { other });
    if (what === 'internalTransfer') {
      // Its fee is a part of what was sent: 1,000 with a fee of 1 brought 999.
      const lands = sum('usdc') - sum('fee');
      return dollars('transfer', left ? -lands : lands, { fee: left ? sum('fee') : ZERO, other });
    }
    if (what !== 'send' && what !== 'spotTransfer') return unknown;
    const coin = str(d.token, 'a move’s coin');
    const [size, worth] = [sum('amount'), coin === 'USDC' ? sum('amount') : sum('usdcValue')];
    if (!left) return dollars('transfer', size, { coin, worth, other });
    // The sender pays on top: in the coin the exchange names, or a little of its own coin.
    const [fee, gas] = [sum('fee'), sum('nativeTokenFee')];
    const feeCoin = fee === ZERO ? 'HYPE' : typeof d.feeToken === 'string' && d.feeToken !== '' ? d.feeToken : 'USDC';
    return dollars('transfer', -size, {
      coin,
      fee: fee === ZERO ? gas : fee,
      feeCoin,
      worth: feeCoin === 'USDC' ? -worth - fee : -worth,
      other,
    });
  });
}

/**
 * Maps every `userNonFundingLedgerUpdates` row into its exact USDC effect on margin-backing cash (both `by list` perps and `together`
 * unified USDC). Any unknown, ambiguous, vault-self, or backstop-liquidation entry carries `null` deltas so callers refuse rather than guess.
 */
export function marginMovesOf(data: Json, address: string): RealMarginMove[] {
  const owner = address.toLowerCase();
  const seen = new Map<string, number>();
  return arr(data, 'the moves').map((raw) => {
    const row = obj(raw, 'a move');
    const atMs = int(row.time, 'a move’s time');
    const d = obj(row.delta, 'a move');
    const kind = str(d.type, 'a move’s kind');
    const hash = str(row.hash, 'a move’s number').toLowerCase();
    const n = seen.get(hash) ?? 0;
    seen.set(hash, n + 1);
    const id = n === 0 ? hash : `${hash}/${n}`;
    const sum = (field: string): Amount => (typeof d[field] === 'string' ? amountOf(d[field], `a move’s ${field}`) : ZERO);
    const unknown: RealMarginMove = { id, atMs, kind, perpDelta: null, unifiedDelta: null };
    const both = (delta: Amount): RealMarginMove => ({ id, atMs, kind, perpDelta: delta, unifiedDelta: delta });

    if (kind === 'deposit') return both(sum('usdc'));
    if (kind === 'withdraw') return both(-(sum('usdc') + sum('fee')));
    if (kind === 'accountClassTransfer') {
      if (typeof d.toPerp !== 'boolean') return unknown;
      const usdc = sum('usdc');
      return { id, atMs, kind, perpDelta: d.toPerp ? usdc : -usdc, unifiedDelta: ZERO };
    }
    if (kind === 'cStakingTransfer') {
      const token = str(d.token, 'a move’s coin');
      return token === 'USDC' ? unknown : { id, atMs, kind, perpDelta: ZERO, unifiedDelta: ZERO };
    }
    if (kind === 'spotGenesis') {
      const amount = sum('amount');
      const token = typeof d.token === 'string' ? d.token : '';
      if (amount === ZERO || token !== 'USDC') return { id, atMs, kind, perpDelta: ZERO, unifiedDelta: ZERO };
      return { id, atMs, kind, perpDelta: ZERO, unifiedDelta: amount };
    }
    if (kind === 'vaultCreate' || kind === 'vaultDeposit') {
      const vault = readAddress(d.vault);
      if (vault === null || vault === owner) return unknown;
      const fee = kind === 'vaultCreate' ? sum('fee') : ZERO;
      return both(-(sum('usdc') + fee));
    }
    if (kind === 'vaultWithdraw' || kind === 'vaultDistribution') {
      const vault = readAddress(d.vault);
      if (vault === null || vault === owner) return unknown;
      if (d.user !== undefined && readAddress(d.user) !== owner) return unknown;
      return both(sum(kind === 'vaultWithdraw' ? 'netWithdrawnUsd' : 'usdc'));
    }
    if (kind === 'vaultLeaderCommission') {
      const who = d.user !== undefined ? readAddress(d.user) : owner;
      if (who !== owner) return unknown;
      return both(sum('usdc'));
    }
    if (kind === 'reserveRequestWeight') return both(-sum('usdc'));

    const [from, to] = [readAddress(d.user), readAddress(d.destination)];
    if (from === null || to === null) return unknown;
    if (from !== owner && to !== owner) return unknown;
    if (kind === 'subAccountTransfer') {
      if (from === to) return both(ZERO);
      return both(from === owner ? -sum('usdc') : sum('usdc'));
    }
    if (kind === 'internalTransfer') {
      if (from === to) return both(ZERO);
      // Sender pays full `usdc`; receiver receives `usdc - fee`.
      return both(from === owner ? -sum('usdc') : sum('usdc') - sum('fee'));
    }
    if (kind === 'spotTransfer') {
      const token = str(d.token, 'a move’s coin');
      const amount = sum('amount');
      const fee = sum('fee');
      const feeCoin = fee === ZERO ? 'HYPE' : typeof d.feeToken === 'string' && d.feeToken !== '' ? d.feeToken : 'USDC';
      const usdcFee = from === owner && feeCoin === 'USDC' ? fee : ZERO;
      let unifiedDelta = -usdcFee;
      if (from !== to && token === 'USDC') {
        unifiedDelta = from === owner ? -(amount + usdcFee) : amount;
      }
      return { id, atMs, kind, perpDelta: ZERO, unifiedDelta };
    }
    if (kind === 'send') {
      if (typeof d.sourceDex !== 'string' || typeof d.destinationDex !== 'string') return unknown;
      const token = str(d.token, 'a move’s coin');
      const amount = sum('amount');
      const fee = sum('fee');
      const feeCoin = fee === ZERO ? 'HYPE' : typeof d.feeToken === 'string' && d.feeToken !== '' ? d.feeToken : 'USDC';
      const usdcFee = from === owner && feeCoin === 'USDC' ? fee : ZERO;
      let unifiedDelta = -usdcFee;
      if (from !== to && token === 'USDC') {
        unifiedDelta = from === owner ? -(amount + usdcFee) : amount;
      }
      const dexDeltas: Record<string, Amount> = {};
      const addDex = (dex: string, delta: Amount) => {
        if (dex === 'spot' || delta === ZERO) return;
        dexDeltas[dex] = (dexDeltas[dex] ?? ZERO) + delta;
      };
      if (token === 'USDC') {
        if (from === owner) addDex(d.sourceDex, -(amount + usdcFee));
        if (to === owner) addDex(d.destinationDex, amount);
      } else if (from === owner && usdcFee !== ZERO) {
        addDex(d.sourceDex, -usdcFee);
      }
      const perpDelta = dexDeltas[''] ?? ZERO;
      const hasNamedDex = Object.keys(dexDeltas).some((k) => k !== '' && dexDeltas[k] !== ZERO);
      return { id, atMs, kind, perpDelta, unifiedDelta, ...(hasNamedDex ? { dexDeltas } : {}) };
    }
    return unknown;
  });
}

/** The token each market list is paid in, by the list's name. The exchange's own list comes first and has none, and a new one is empty at first. */
export const tokensOf = (data: Json): ReadonlyMap<string, number> =>
  new Map(
    arr(data, 'the market lists').flatMap((raw, place) => {
      const { universe, collateralToken } = obj(raw, 'a market list');
      const [market] = arr(universe, 'the markets');
      if (market === undefined) return [];
      const first = str(obj(market, 'a market').name, 'a market’s name');
      return [[place === 0 ? '' : first.slice(0, first.indexOf(':')), int(collateralToken, 'a list’s money')] as const];
    }),
  );

const DOLLAR = 0;
/**
 * External: a prediction market starts at a half, and that stands as its price until somebody orders or trades there. The exchange leaves such a side
 * out of what it says the account is worth: 318.96 for that many dollars and 26,042 of them, and for another the sum without them to two dollars, where
 * they would have made 1,807.50 (1 January 2027). So that half is nobody's price.
 */
const START = { markPx: parseAmount('0.5'), prevDayPx: ZERO, dayNtlVlm: ZERO };
const neverTraded = (price: { readonly [key: string]: Json }): boolean =>
  typeof price.coin === 'string' &&
  predictionOf(price.coin) !== null &&
  price.midPx === null &&
  Object.entries(START).every(([name, start]) => typeof price[name] === 'string' && amountOf(price[name], 'a price') === start);
export function coinPricesOf(data: Json): RealCoins {
  const [meta, contexts] = arr(data, 'the coins');
  const marks = new Map(
    arr(contexts, 'the prices').map((raw) => {
      const price = obj(raw, 'a price');
      return [str(price.coin, 'a price’s pair'), neverTraded(price) ? undefined : price.markPx] as const;
    }),
  );
  const prices = new Map<number, Amount>([[DOLLAR, parseAmount('1')]]);
  const pairs = new Map<string, { token: number; paidIn: number }>();
  const named = new Map<string, number | null>();
  // External: every one of its prediction markets is paid in USDC (418 of 418, `outcomeMeta`, read 25 Dec 2026).
  for (const [name, mark] of marks) {
    const token = predictionOf(name);
    if (token === null) continue;
    pairs.set(name, { token, paidIn: DOLLAR });
    if (typeof mark === 'string') prices.set(token, amountOf(mark, 'a price'));
  }
  for (const raw of arr(obj(meta, 'the coins').tokens, 'the coins')) {
    const { name, index } = obj(raw, 'a coin');
    const coin = str(name, 'a coin’s name');
    named.set(coin, named.has(coin) ? null : int(index, 'a coin’s number'));
  }
  for (const raw of arr(obj(meta, 'the coins').universe, 'the pairs')) {
    const pair = obj(raw, 'a pair');
    const name = str(pair.name, 'a pair’s name');
    const [token, paidIn] = arr(pair.tokens, 'the two sides of a pair').map((side) => int(side, 'a coin’s number'));
    if (token === undefined || paidIn === undefined) throw new Error('venue answer: a pair has no two sides');
    pairs.set(name, { token, paidIn });
    const mark = marks.get(name);
    // The first pair for dollars is the coin's own; a coin nobody trades has no price, and that is never zero.
    if (paidIn === DOLLAR && typeof mark === 'string' && !prices.has(token)) prices.set(token, amountOf(mark, 'a price'));
  }
  // External: a few coins trade only against another dollar, and the exchange's total of an account counts them by that pair (read 26 Dec 2026).
  const byDollars = new Map(prices);
  for (const [name, { token, paidIn }] of pairs) {
    const [mark, each] = [marks.get(name), byDollars.get(paidIn)];
    if (each !== undefined && typeof mark === 'string' && !prices.has(token)) prices.set(token, mul(amountOf(mark, 'a price'), each));
  }
  return { prices, pairs, named };
}

const near = (a: Amount, b: Amount): boolean => (a > b ? a - b : b - a) < parseAmount('0.01');

/**
 * Whether two readings are of the same moment. The exchange sends positions, coins and orders one after the other, so one reading may mix
 * two prices: then the dollars without the open profit are not the same in the next one.
 */
export function agree(a: Omit<RealAccount, 'steady' | 'leverage'>, b: Omit<RealAccount, 'steady' | 'leverage'>): boolean {
  const booked = ({ money, lists, coins }: typeof a): Map<number | string, Amount> => {
    const held = new Map<number | string, Amount>(coins.map(({ token, name, total }) => [token ?? name, total]));
    for (const { token, worth, positions } of lists) {
      const profit = positions.reduce((sum, p) => sum + p.profit, ZERO);
      held.set(token, (held.get(token) ?? ZERO) + (money === 'by list' ? worth : ZERO) - profit);
    }
    return held;
  };
  const shape = ({ lists, orders, sliced }: typeof a): string =>
    JSON.stringify([
      lists.flatMap(({ positions }) => positions.map(({ coin, size, isolated, leverage }) => [coin, String(size), isolated, leverage])),
      orders.map(({ id, size }) => [id, String(size)]),
      sliced.length,
    ]);
  const [one, two] = [booked(a), booked(b)];
  return (
    a.money === b.money &&
    shape(a) === shape(b) &&
    [...new Set([...one.keys(), ...two.keys()])].every((token) => near(one.get(token) ?? ZERO, two.get(token) ?? ZERO))
  );
}
