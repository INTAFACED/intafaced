import { div, mul, parseAmount, SCALE, sum, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { arr, int, obj, str, type Json } from '@intafaced/venue-hyperliquid/wire-json';
import type {
  PublicBook,
  PublicCandle,
  PublicFill,
  PublicMarginMode,
  PublicMarket,
  PublicMarketKind,
  PublicOrder,
  PublicPlace,
  PublicPosition,
  PublicPrice,
  PublicRole,
  PublicSlicedOrder,
  PublicTerms,
} from './types.js';

type Answer = Json | undefined;

/** External: the exchange writes some figures with more decimals than our amounts hold. They are cut, never rounded up. */
export function amountOf(value: Answer, what: string): Amount {
  const [, kept] = /^(-?\d+(?:\.\d{1,18})?)\d*$/.exec(str(value, what)) ?? [];
  if (kept === undefined) throw new Error(`venue answer: ${what} is not an amount`);
  return parseAmount(kept);
}

const amountOrNull = (value: Answer, what: string): Amount | null => (value === null || value === undefined ? null : amountOf(value, what));
const absolute = (value: Amount): Amount => (value < ZERO ? -value : value);
const sideOf = (value: Answer): 'buy' | 'sell' => {
  if (value === 'B') return 'buy';
  if (value === 'A') return 'sell';
  throw new Error('venue answer: an order has no side');
};

function positionOf(raw: Answer): PublicPosition | null {
  const position = obj(obj(raw, 'an open position').position, 'a position');
  const size = amountOf(position.szi, 'a position’s size');
  if (size === ZERO) return null;
  const leverage = obj(position.leverage, 'a leverage');
  const own = leverage.type === 'isolated';
  if (!own && leverage.type !== 'cross') throw new Error('venue answer: a position has no kind of margin');
  const forced = amountOrNull(position.liquidationPx, 'a forced close');
  return {
    coin: str(position.coin, 'a position’s market'),
    side: size > ZERO ? 'long' : 'short',
    size: absolute(size),
    value: absolute(amountOf(position.positionValue, 'a position’s value')),
    profit: amountOf(position.unrealizedPnl, 'an open profit'),
    margin: amountOf(position.marginUsed, 'a position’s margin'),
    marginOwn: own,
    leverage: int(leverage.value, 'a leverage'),
    forcedClose: forced !== null && forced > ZERO ? forced : null,
  };
}

export function placesOf(data: Json): PublicPlace[] {
  return arr(obj(data, 'an account').clearinghouseStates, 'the lists of an account').map((row) => {
    const [list, state] = arr(row, 'a list of an account');
    const place = obj(state, 'the state of a list');
    return {
      list: str(list, 'a list’s name'),
      equity: amountOf(obj(place.crossMarginSummary, 'a margin summary').accountValue, 'the money of a list'),
      positions: arr(place.assetPositions, 'open positions')
        .map(positionOf)
        .filter((position) => position !== null),
    };
  });
}

/** The exchange's own time of what it says about an account: the oldest of its lists. */
export const timeOf = (data: Json): number =>
  Math.min(
    ...arr(obj(data, 'an account').clearinghouseStates, 'the lists of an account').map((row) =>
      int(obj(arr(row, 'a list of an account')[1], 'the state of a list').time, 'the time of a list'),
    ),
  );

type Kind = Pick<PublicOrder, 'kind' | 'triggersLimit'>;
/** External: the exchange's words for orders that wait for a price. Its page on order types names the last two, its answers the two before. */
const WAKING: ReadonlyMap<Answer, Kind> = new Map([
  ['Stop Market', { kind: 'stop', triggersLimit: false }],
  ['Stop Limit', { kind: 'stop', triggersLimit: true }],
  ['Take Profit Market', { kind: 'target', triggersLimit: false }],
  ['Take Profit Limit', { kind: 'target', triggersLimit: true }],
  ['Take Market', { kind: 'target', triggersLimit: false }],
  ['Take Limit', { kind: 'target', triggersLimit: true }],
]);
const UNKNOWN: Kind = { kind: 'unknown', triggersLimit: false };
/**
 * An order whose kind we don't know stays "unknown". It must never pass for a stop, nor for harmless. The same goes for one without a
 * size, unless the exchange says that it closes the whole position.
 */
function kindOf(order: { readonly [key: string]: Json }, size: Amount): Kind {
  if (size === ZERO && order.isPositionTpsl !== true) return UNKNOWN;
  if (order.isTrigger === true) return WAKING.get(order.orderType) ?? UNKNOWN;
  return order.isTrigger === false && order.orderType === 'Limit' ? { kind: 'limit', triggersLimit: false } : UNKNOWN;
}

/**
 * External: `openOrders` sends an exit attached to a resting entry twice — nested under the entry's `children` and again at top level
 * with the same `oid`. Until the entry fills, those exits aren't armed and must never pass for live stops.
 */
function waitingExitsOf(orders: readonly { readonly [key: string]: Json }[]): ReadonlySet<number> {
  const waiting = new Set<number>();
  const collect = (children: Answer, rootOid: number): void => {
    for (const raw of arr(children ?? [], 'the exits of an order')) {
      const child = obj(raw, 'a waiting exit');
      const oid = int(child.oid, 'a waiting exit’s number');
      if (oid !== rootOid) waiting.add(oid);
      collect(child.children, rootOid);
    }
  };
  for (const order of orders) {
    if (order.isTrigger === true) continue;
    collect(order.children, int(order.oid, 'an order’s number'));
  }
  return waiting;
}

export function ordersOf(data: Json): PublicOrder[] {
  const raw = arr(obj(data, 'open orders').orders, 'the open orders').map((item) => obj(item, 'an open order'));
  const waiting = waitingExitsOf(raw);
  return raw.flatMap((order): PublicOrder[] => {
    const oid = int(order.oid, 'an order’s number');
    if (waiting.has(oid)) return [];
    const size = amountOf(order.sz, 'an order’s size');
    return [
      {
        id: String(oid),
        coin: str(order.coin, 'an order’s market'),
        side: sideOf(order.side),
        ...kindOf(order, size),
        size,
        price: amountOf(order.limitPx, 'an order’s price'),
        trigger: order.isTrigger === true ? amountOf(order.triggerPx, 'a trigger price') : null,
        closesOnly: order.reduceOnly === true || order.isPositionTpsl === true,
        placedAtMs: int(order.timestamp, 'an order’s time'),
      },
    ];
  });
}

/** External: the stream sends pairs of a number and an order; an older form sends the order alone. */
export function slicedOrdersOf(data: Json): PublicSlicedOrder[] {
  return arr(obj(data, 'sliced orders').states, 'the sliced orders').map((raw, place) => {
    const [number, state] = Array.isArray(raw) ? raw : [undefined, raw];
    const order = obj(state, 'a sliced order');
    const coin = str(order.coin, 'a sliced order’s market');
    return { id: number === undefined ? `${coin}:${place}` : String(number), coin, closesOnly: order.reduceOnly === true };
  });
}

/** External: the first message about trades only holds those from before. */
export const isOldNews = (data: Json): boolean => obj(data, 'trades').isSnapshot === true;

export function fillsOf(data: Json, address: string): PublicFill[] {
  return arr(obj(data, 'trades').fills, 'the trades').map((raw) => {
    const fill = obj(raw, 'a trade');
    const forced = fill.liquidation;
    const closed = forced === undefined || forced === null ? undefined : obj(forced, 'a forced close').liquidatedUser;
    return {
      id: String(int(fill.tid, 'a trade’s number')),
      orderId: String(int(fill.oid, 'an order’s number')),
      coin: str(fill.coin, 'a trade’s market'),
      side: sideOf(fill.side),
      price: amountOf(fill.px, 'a trade’s price'),
      size: amountOf(fill.sz, 'a trade’s size'),
      before: amountOf(fill.startPosition, 'the position before a trade'),
      result: amountOf(fill.closedPnl, 'a trade’s result'),
      fee: amountOf(fill.fee, 'a trade’s fee'),
      forced: typeof closed === 'string' && closed.toLowerCase() === address,
      atMs: int(fill.time, 'a trade’s time'),
    };
  });
}

/** External: the exchange's words for the kinds of address. */
const ROLES: ReadonlyMap<string, PublicRole> = new Map([
  ['user', 'person'],
  ['vault', 'vault'],
  ['subAccount', 'sub-account'],
  ['agent', 'trading key'],
  ['missing', 'never traded'],
]);
const MODES: ReadonlyMap<string, PublicMarginMode> = new Map([
  ['default', 'by list'],
  ['disabled', 'by list'],
  ['unifiedAccount', 'one for all'],
  ['portfolioMargin', 'portfolio'],
]);

export const roleOf = (data: Json): PublicRole => ROLES.get(str(obj(data, 'a role').role, 'a role')) ?? 'unknown';
export const marginModeOf = (data: Json): PublicMarginMode => MODES.get(str(data, 'a kind of margin')) ?? 'unknown';

export function tradingKeysOf(data: Json): NonNullable<PublicTerms['tradingKeys']> {
  return arr(data ?? [], 'the trading keys').map((raw) => {
    const key = obj(raw, 'a trading key');
    const name = typeof key.name === 'string' ? key.name : '';
    return {
      id: `${str(key.address, 'a trading key')}/${name}`,
      name,
      untilMs: typeof key.validUntil === 'number' && key.validUntil > 0 ? key.validUntil : null,
    };
  });
}

/** Without the open profit: an account that shares one pot of money has it in this figure. */
export function dollarsOf(data: Json, places: readonly PublicPlace[]): Amount {
  const row = arr(obj(data, 'the coins').balances, 'the coins')
    .map((raw) => obj(raw, 'a coin'))
    .find(({ coin }) => coin === 'USDC');
  const total = row === undefined ? ZERO : amountOf(row.total, 'the dollars');
  return total - sum(places.flatMap(({ positions }) => positions.map(({ profit }) => profit)));
}

export function loansOf(data: Json): Amount {
  const rows = arr(obj(data ?? {}, 'the loans').tokenToState ?? [], 'the loans');
  return sum(
    rows.map((row) => {
      const [, raw] = arr(row, 'a loan');
      const { borrow = null } = obj(raw, 'a loan');
      return borrow === null ? ZERO : amountOf(obj(borrow, 'a loan').value, 'a loan');
    }),
  );
}

export function subAccountsInUseOf(data: Json): number {
  return arr(data ?? [], 'the sub-accounts').filter((raw) => {
    const account = obj(raw, 'a sub-account');
    const state = obj(account.clearinghouseState, 'a sub-account’s state');
    const { balances = [] } = obj(account.spotState ?? {}, 'a sub-account’s coins');
    return (
      amountOf(obj(state.marginSummary, 'a margin summary').accountValue, 'a sub-account’s money') !== ZERO ||
      arr(state.assetPositions, 'a sub-account’s positions').length > 0 ||
      arr(balances, 'a sub-account’s coins').some((coin) => amountOf(obj(coin, 'a coin').total, 'a coin’s amount') > ZERO)
    );
  }).length;
}

/** External: markets of a list somebody else runs come with its name in front, or without. */
export const fullMarketsOf = (data: Json, list: string): string[] =>
  arr(data, 'the full markets').map((raw) => {
    const coin = str(raw, 'a full market');
    return coin.includes(':') || list === '' ? coin : `${list}:${coin}`;
  });

export function priceOf(data: Json, atMs: number): PublicPrice {
  const { coin, ctx } = obj(data, 'a price');
  const price = obj(ctx, 'a price');
  const yesterday = amountOrNull(price.prevDayPx, 'the price of yesterday');
  return {
    coin: str(coin, 'a price’s market'),
    mark: amountOf(price.markPx, 'a mark price'),
    oracle: amountOf(price.oraclePx, 'an oracle price'),
    funding: amountOf(price.funding, 'a funding rate'),
    dayBefore: yesterday !== null && yesterday > ZERO ? yesterday : null,
    atMs,
  };
}

export function bookOf(data: Json): PublicBook {
  const book = obj(data, 'an order book');
  const [bids, asks] = arr(book.levels, 'the sides of a book').map((side) =>
    arr(side, 'a side of a book').map((raw) => {
      const level = obj(raw, 'a level of a book');
      return { price: amountOf(level.px, 'a level’s price'), size: amountOf(level.sz, 'a level’s size') };
    }),
  );
  if (bids === undefined || asks === undefined) throw new Error('venue answer: an order book has no two sides');
  return { coin: str(book.coin, 'a book’s market'), atMs: int(book.time, 'a book’s time'), bids, asks };
}

export const candlesOf = (data: Json): PublicCandle[] =>
  arr(data, 'the candles').map((raw) => {
    const candle = obj(raw, 'a candle');
    return {
      openMs: int(candle.t, 'a candle’s time'),
      open: amountOf(candle.o, 'a candle’s open'),
      high: amountOf(candle.h, 'a candle’s high'),
      low: amountOf(candle.l, 'a candle’s low'),
      close: amountOf(candle.c, 'a candle’s close'),
    };
  });

/** The exchange's own list comes first and has no name. */
export const listsOf = (data: Json): string[] =>
  arr(data, 'the market lists').map((raw) => (raw === null ? '' : str(obj(raw, 'a market list').name, 'a market list’s name')));

export interface MarketsAnswer {
  readonly markets: readonly PublicMarket[];
  readonly prices: readonly PublicPrice[];
  /** The money that positions of this list stand on: "USDC". */
  readonly money: string;
}

/** External: the numbers of the dollars that lists count in. */
const MONEY: ReadonlyMap<number, string> = new Map([
  [0, 'USDC'],
  [235, 'USDE'],
  [268, 'USDT'],
  [360, 'USDH'],
]);

/** External: a table with a number below this one isn't listed. It is itself the one leverage the market allows. */
const FIRST_LISTED_TABLE = 50;
type Steps = PublicMarket['steps'];
function stepsOf(table: Answer, tables: ReadonlyMap<number, Steps>): Steps {
  const id = int(table, 'a market’s margin table');
  const steps = tables.get(id) ?? (id > 0 && id < FIRST_LISTED_TABLE ? [{ from: ZERO, maxLeverage: id }] : []);
  if (steps.length === 0) throw new Error('venue answer: a market has no margin table');
  return steps;
}

/** External: the exchange's own fee for an ordinary account (docs, Fees, 23 December 2026). */
const TAKER_RATE = parseAmount('0.00045');
const GROWTH_SHARE = 10n;
/**
 * External: whoever runs a list adds a share of their own, at least the exchange's fee once more, and in growth mode a tenth of all that
 * is taken. The exchange's own markets have neither field.
 */
function takerRateOf(market: { readonly [key: string]: Json }): Amount {
  if (market.deployerFeeScale === undefined) return TAKER_RATE;
  const scale = amountOf(market.deployerFeeScale, 'a fee');
  const rate = mul(TAKER_RATE, scale < SCALE ? scale + SCALE : scale * 2n);
  return market.growthMode === 'enabled' ? div(rate, GROWTH_SHARE * SCALE) : rate;
}

export function marketsOf(data: Json, atMs: number): MarketsAnswer {
  const [meta, contexts] = arr(data, 'the markets');
  const { universe, marginTables, collateralToken } = obj(meta, 'the markets');
  const now = arr(contexts, 'the prices');
  const tables = new Map(
    arr(marginTables, 'the margin tables').map((row): [number, Steps] => {
      const [id, table] = arr(row, 'a margin table');
      const steps = arr(obj(table, 'a margin table').marginTiers, 'a margin table').map((raw) => {
        const step = obj(raw, 'a margin step');
        return { from: amountOf(step.lowerBound, 'a margin step'), maxLeverage: int(step.maxLeverage, 'a margin step') };
      });
      return [int(id, 'a margin table’s number'), steps];
    }),
  );
  const markets = arr(universe, 'the markets').map((raw) => {
    const market = obj(raw, 'a market');
    return {
      coin: str(market.name, 'a market’s name'),
      sizeDecimals: int(market.szDecimals, 'a market’s size step'),
      steps: stepsOf(market.marginTableId, tables),
      ownMarginOnly: market.onlyIsolated === true,
      takerRate: takerRateOf(market),
      gone: market.isDelisted === true,
    };
  });
  if (now.length !== markets.length) throw new Error('venue answer: the prices don’t fit the markets');
  return {
    markets: markets.filter(({ gone }) => !gone).map(({ gone: _gone, ...market }) => market),
    prices: markets.flatMap(({ coin, gone }, place) => {
      const ctx = now[place];
      // A market without a price is left out. It is never zero.
      return gone || ctx === undefined || obj(ctx, 'a price').markPx === null ? [] : [priceOf({ coin, ctx }, atMs)];
    }),
    money: MONEY.get(int(collateralToken ?? 0, 'a list’s money')) ?? `token ${String(collateralToken)}`,
  };
}

/** External: the exchange's words for what a market is about. A coin has no kind here, and neither has a word we don't know. */
const KINDS: ReadonlyMap<string, PublicMarketKind> = new Map([
  ['stock', 'stock'],
  ['stocks', 'stock'],
  ['preipo', 'stock'],
  ['indices', 'index'],
  ['rates', 'index'],
  ['commodities', 'commodity'],
  ['fx', 'currency'],
]);

export const kindsOf = (data: Json): ReadonlyMap<string, PublicMarketKind> =>
  new Map(
    arr(data, 'the kinds of markets').flatMap((row): [string, PublicMarketKind][] => {
      const [coin, note] = arr(row, 'the kind of a market');
      const { category } = obj(note, 'the kind of a market');
      const kind = typeof category === 'string' ? KINDS.get(category.toLowerCase()) : undefined;
      return kind === undefined ? [] : [[str(coin, 'a market’s name'), kind]];
    }),
  );
