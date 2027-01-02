import { abs, add, compare, div, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { RealAccount, RealCoins, RealOrder, RealPosition, RealRecord } from '@intafaced/address-reader';
import type { AccountCopyLeft, AccountCopyMade, AccountCopyOrder, AccountCopyTurned, AccountFound } from '@intafaced/venue-contracts';
import { entryPriceOf, freeCoin, hourOf, riskOf, type PlacedOrder } from './account.js';
import type { AccountChange } from './change.js';
import { coinSymbol, COIN_UNIT, tradedAs } from './coins.js';
import { ASSET, MAX_OPEN_ORDERS, MONEY_UNIT } from './engine.js';
import { VOLUME_DAYS } from './fees.js';
import { symbolOf, type PracticeMarket } from './market.js';

/** External: the exchange's own numbers of its tokens (its `spotMeta`, read 24 Dec 2026). A name proves nothing there: anybody may take one. */
export const DOLLAR = 0;
const OTHER_DOLLARS: ReadonlySet<number> = new Set([235, 268, 360]);
export const isDollar = (token: number): boolean => token === DOLLAR || OTHER_DOLLARS.has(token);
/** The same source: coins that stand for one a person can own here, some of them brought in by two different bridges. */
export const OWNABLE: ReadonlyMap<number, string> = new Map([
  [150, 'HYPE'],
  [197, 'BTC'],
  [221, 'ETH'],
  [254, 'SOL'],
  [341, 'LINK'],
  [346, 'AAVE'],
  [347, 'AVAX'],
  [365, 'DOGE'],
  [367, 'XRP'],
  [436, 'BNB'],
  [451, 'AVAX'],
  [513, 'NEAR'],
]);
const MOST_LEFT_NAMED = 100;
const DAY_MS = 86_400_000;
const CENT = MONEY_UNIT * 10_000n;

export interface CopySource {
  readonly address: string;
  /** False: a borrowed book. Then neither its address nor what else that address holds is told or kept. */
  readonly shown: boolean;
  readonly real: RealAccount;
  readonly coins: RealCoins;
  /** What it traded on each of the last days. Null: not known, and then its fees begin at the first tier. */
  readonly volume: ReadonlyMap<string, Amount> | null;
  /** What the exchange counts for the address in all, now and before. Null: not known. */
  readonly record: RealRecord | null;
}

export interface CopyInto {
  /** A market that is here, or undefined. */
  marketOf(symbol: string): PracticeMarket | undefined;
  markOf(symbol: string): Amount | null;
  /** The order's own name here, made from its number there. */
  cloidOf(id: string): string;
  /** Tells this exchange's file apart from every other one. */
  readonly epoch: string;
}

const downTo = (amount: Amount, unit: Amount): Amount => {
  const rest = amount % unit;
  return amount - (rest < ZERO ? rest + unit : rest);
};

/** The exchange's own price leads: it keeps the margins of an account's lists apart, or lends against coins, where the account here has one margin. */
const saidEnd = (real: RealPosition | undefined, here: Amount | null): Amount | null =>
  real?.liquidation === undefined ? here : real.liquidation;

/**
 * Writes a public account into a new one here, as it stood at that moment. What a position cost is its value less its result there, so
 * the copied dollars are all dollars without the open results, and the copy is worth the same to a millionth. Null: there is nothing.
 */
export function writeCopy(
  tx: AccountChange,
  { address, shown, real, coins, volume, record }: CopySource,
  into: CopyInto,
): AccountFound | null {
  const s = tx.state;
  const left: AccountCopyLeft[] = [];
  const turned: AccountCopyTurned[] = [];
  const worthOf = (token: number, amount: Amount): Amount | null => {
    const price = coins.prices.get(token);
    return price === undefined ? null : mul(amount, price);
  };

  const held = new Map<number, Amount>();
  const names = new Map<number, string>();
  const has = (token: number, amount: Amount) => held.set(token, add(held.get(token) ?? ZERO, amount));
  for (const { token, name, total } of real.coins) {
    if (token === null) {
      left.push({ what: 'coin', name, side: null, size: total, worth: null, why: 'not_here' });
      continue;
    }
    names.set(token, name);
    has(token, total);
  }
  if (real.money === 'by list') for (const { token, worth } of real.lists) has(token, worth);
  const there = [...held].reduce((sum, [token, amount]) => add(sum, worthOf(token, amount) ?? ZERO), ZERO);

  // Positions. The result of one that has no market here stays in the dollars, as if it had been closed at the exchange's price.
  const marks = new Map<string, Amount>();
  const said = new Map<string, RealPosition>();
  let results = ZERO;
  let ownMargins = ZERO;
  let shared = ZERO;
  for (const { token, positions } of real.lists)
    for (const p of positions) {
      const m = token === DOLLAR ? into.marketOf(symbolOf(p.coin)) : undefined;
      if (!m) {
        const side = p.size > ZERO ? 'long' : 'short';
        left.push({ what: 'position', name: p.coin, side, size: abs(p.size), worth: abs(p.value), why: 'not_here' });
        continue;
      }
      const margin = p.isolated ? sub(p.margin, p.profit) : ZERO;
      s.positions.set(m.symbol, { size: p.size, cost: sub(p.value, p.profit), margin, fundedThrough: hourOf(real.atMs) });
      s.settings.set(m.symbol, { x: p.leverage, mode: p.isolated ? 'isolated' : 'cross' });
      marks.set(m.symbol, div(p.value, p.size));
      said.set(m.symbol, p);
      results = add(results, p.profit);
      ownMargins = add(ownMargins, margin);
      if (!p.isolated) shared = add(shared, sub(needed(p), p.profit));
    }
  has(DOLLAR, -results);
  for (const [coin, { leverage, isolated }] of real.leverage) {
    const m = into.marketOf(symbolOf(coin));
    if (m && !s.settings.has(m.symbol)) s.settings.set(m.symbol, { x: leverage, mode: isolated ? 'isolated' : 'cross' });
  }

  // Coins and dollars
  let dollars = held.get(DOLLAR) ?? ZERO;
  const own = new Map<number, Amount>();
  const turn = (token: number, amount: Amount, why: AccountCopyTurned['why']): void => {
    const worth = downTo(worthOf(token, amount) ?? ZERO, MONEY_UNIT);
    dollars = add(dollars, worth);
    turned.push({ coin: names.get(token) ?? String(token), amount, dollars: worth, why });
  };
  for (const [token, amount] of held) {
    if (token === DOLLAR || amount === ZERO) continue;
    const worth = worthOf(token, amount);
    if (worth !== null && OTHER_DOLLARS.has(token)) turn(token, amount, 'other_dollar');
    else if (worth !== null && amount < ZERO) turn(token, amount, 'loan');
    else if (OWNABLE.has(token) && amount > ZERO) own.set(token, amount);
    else left.push({ what: 'coin', name: names.get(token) ?? String(token), side: null, size: amount, worth, why: 'not_here' });
  }
  if (real.money === 'with loans' || dollars < ZERO) {
    // There the coins stand behind the loan and the positions. Here only dollars do, so as many coins are sold as both need.
    const byWorth = [...own].sort(([a, x], [b, y]) => compare(worthOf(b, y) ?? ZERO, worthOf(a, x) ?? ZERO));
    for (const [token, amount] of byWorth) {
      const short = sub(add(shared, ownMargins), dollars);
      const price = coins.prices.get(token);
      if (short <= ZERO || !price) break;
      const sold = -downTo(-div(short, price, 'ceil'), COIN_UNIT);
      const all = compare(sold, amount) >= 0;
      own.set(token, all ? ZERO : sub(amount, sold));
      turn(token, all ? amount : sold, 'loan');
    }
  }
  dollars = downTo(dollars, MONEY_UNIT);
  tx.put('copy', 'copy', dollars);
  s.cash = sub(s.cash, ownMargins);
  const byCoin = new Map<string, { size: Amount; worth: Amount }>();
  for (const [token, amount] of own) {
    const coin = OWNABLE.get(token);
    if (coin === undefined || amount === ZERO) continue;
    const { size, worth } = byCoin.get(coin) ?? { size: ZERO, worth: ZERO };
    byCoin.set(coin, { size: add(size, amount), worth: add(worth, worthOf(token, amount) ?? ZERO) });
  }
  for (const [coin, { size }] of byCoin) tx.hold(coin, `copy:${coin}`, size);
  for (const day of [...(volume?.keys() ?? [])].sort().slice(-VOLUME_DAYS)) s.volume.set(day, volume?.get(day) ?? ZERO);

  const written = writeOrders(tx, real, { coins, into, shown });
  left.push(...written.left);
  for (const { coin, side, left: size } of real.sliced) left.push({ what: 'order', name: coin, side, size, worth: null, why: 'in_slices' });

  const here = [...byCoin.values()].reduce((sum, { worth }) => add(sum, worth), add(dollars, results));
  if (s.positions.size === 0 && s.orders.size === 0 && here < CENT) return null;
  const rank = { position: 0, order: 1, coin: 2 };
  left.sort((a, b) => rank[a.what] - rank[b.what] || compare(b.worth ?? ZERO, a.worth ?? ZERO));
  const marketOf = (symbol: string): PracticeMarket => {
    const m = into.marketOf(symbol);
    if (!m) throw new Error(`${symbol} left while an account was copied`);
    return m;
  };
  const risk = riskOf(s, (symbol) => marks.get(symbol) ?? null, marketOf);
  return {
    address: shown ? address : null,
    at: new Date(real.atMs),
    steady: real.steady,
    ...(real.ordersCut && { ordersCut: true as const }),
    there,
    here,
    ...besideOf({ record, shown }, there),
    dollars,
    positions: (risk?.positions ?? [])
      .map(({ symbol, position, mode, x, value, unrealised, initial, liquidation }) => ({
        symbol,
        side: position.size > ZERO ? ('long' as const) : ('short' as const),
        size: abs(position.size),
        entry: said.get(symbol)?.entry ?? entryPriceOf(position, marketOf(symbol).tick),
        leverage: x,
        isolated: mode === 'isolated',
        margin: mode === 'isolated' ? position.margin : initial,
        value: abs(value),
        result: unrealised,
        liquidation: saidEnd(said.get(symbol), liquidation.known ? liquidation.value : null),
      }))
      .sort((a, b) => compare(b.value, a.value)),
    orders: written.orders,
    coins: [...byCoin].map(([coin, of]) => ({ coin, ...of })).sort((a, b) => compare(b.worth, a.worth)),
    left: left.slice(0, MOST_LEFT_NAMED),
    leftInAll: left.length,
    turned,
  };
}

/** What came before the copy is kept beside it, once it is read. */
export type KeptCopy = Omit<AccountCopyMade, 'past'> & {
  /** What trading futures had ever made there when it was read. A past that is read later begins from it. Null or absent: not known. */
  readonly futures?: Amount | null;
  readonly openingCoins?: AccountFound['coins'];
  readonly openingPositions?: readonly Pick<AccountFound['positions'][number], 'symbol' | 'side' | 'size' | 'result'>[];
};

/** What the person is told of it. */
export const toldOf = ({
  futures: _ours,
  openingCoins: _coins,
  openingPositions: _positions,
  ...made
}: KeptCopy): Omit<AccountCopyMade, 'past'> => made;

/** What is kept of it with the account: what was copied and what wasn't. */
export const keptOf = (
  { dollars: _now, history: _before, ...found }: AccountFound,
  { record, shown }: Beside,
  made: Pick<KeptCopy, 'reading' | 'copiedAt' | 'openResult'>,
): KeptCopy => ({
  ...found,
  // of a borrowed book it would say whose it is
  futures: shown && record ? record.now.futures : null,
  ...made,
  openingCoins: found.coins,
  openingPositions: found.positions.map(({ symbol, side, size, result }) => ({ symbol, side, size, result })),
  positions: found.positions.length,
  orders: found.orders.length,
  coins: found.coins.length,
});

type Beside = Pick<CopySource, 'record' | 'shown'>;
/** Only the public balance line, with none of the account's activity. */
export const historyOf = (record: NonNullable<Beside['record']>) => record.points.map(({ atMs, worth }) => ({ at: new Date(atMs), worth }));

/** What can accompany a pasted address into its copy. */
export const besideOf = ({ record, shown }: Beside, there: Amount): Pick<AccountFound, 'elsewhere' | 'history'> =>
  record && shown ? { elsewhere: besides(record.now.worth, there), history: historyOf(record) } : { elsewhere: null, history: null };

/** The exchange counts its total at another second, so a difference that a price can make is none. */
function besides(total: Amount, there: Amount): Amount {
  const more = sub(total, there);
  return more > MONEY_UNIT * 1_000_000n && more * 100n > abs(total) ? downTo(more, CENT) : ZERO;
}

/** What an open position that shares the account's money needs of it. */
const needed = ({ value, leverage }: RealPosition): Amount => {
  const x = BigInt(leverage);
  return (abs(value) + x - 1n) / x;
};

/** Orders keep their price, their trigger and the time they were placed. What was filled of one before is part of its position. */
function writeOrders(
  tx: AccountChange,
  { orders, atMs }: RealAccount,
  { coins, into, shown }: { readonly coins: RealCoins; readonly into: CopyInto; readonly shown: boolean },
): { readonly left: readonly AccountCopyLeft[]; readonly orders: readonly AccountCopyOrder[] } {
  const s = tx.state;
  const left: AccountCopyLeft[] = [];
  const written: AccountCopyOrder[] = [];
  const leave = (o: RealOrder, why: AccountCopyLeft['why']) =>
    left.push({ what: 'order', name: o.coin, side: o.side, size: o.size, worth: null, why });

  const taken: {
    readonly o: RealOrder & { readonly kind: AccountCopyOrder['kind'] };
    readonly symbol: string;
    readonly coin: string | null;
    readonly size: Amount;
    readonly far: Amount;
  }[] = [];
  const entries = new Map(orders.map((one) => [one.id, one]));
  for (const o of orders) {
    const pair = coins.pairs.get(o.coin);
    const coin = pair && pair.paidIn === DOLLAR ? OWNABLE.get(pair.token) : undefined;
    const symbol = pair ? (coin === undefined ? null : coinSymbol(coin)) : symbolOf(o.coin);
    if (symbol === null || !into.marketOf(tradedAs(symbol))) {
      leave(o, 'not_here');
      continue;
    }
    const position = s.positions.get(symbol)?.size ?? ZERO;
    const closes = position !== ZERO && position > ZERO === (o.side === 'sell');
    // For the whole position it has no size of its own. Behind an entry that is what will be open once that has filled, so it counts here already.
    const entry = o.behind === null ? undefined : entries.get(o.behind);
    const then = entry ? add(position, entry.side === 'buy' ? entry.size : sub(ZERO, entry.size)) : position;
    const size = o.wholePosition && o.size === ZERO ? abs(then) : o.size;
    const { kind } = o;
    if (kind === 'unknown' || (pair && kind !== 'limit') || (size === ZERO && !o.wholePosition)) leave(o, 'unknown_kind');
    else if (o.closesOnly && !closes && o.behind === null) leave(o, 'closes_nothing');
    else {
      const at = o.trigger ?? o.price;
      const mark = into.markOf(tradedAs(symbol)) ?? at;
      // A stop is never what stays behind while an entry comes along.
      const far = o.closesOnly && o.trigger !== null ? -1n : div(abs(sub(at, mark)), mark);
      taken.push({ o: { ...o, kind }, symbol, coin: coin ?? null, size, far });
    }
  }
  taken.sort((a, b) => compare(a.far, b.far));
  for (const { o } of taken.splice(MAX_OPEN_ORDERS)) leave(o, 'too_many');
  // An entry before the exits that hang on it, else as they were placed: whoever came first is filled first.
  taken.sort((a, b) => Number(a.o.behind !== null) - Number(b.o.behind !== null) || a.o.placedAtMs - b.o.placedAtMs);
  for (const { o, symbol, coin, size } of taken) {
    const parent = o.behind === null ? null : into.cloidOf(o.behind);
    if (parent !== null && !s.orders.has(parent)) {
      leave(o, 'closes_nothing');
      continue;
    }
    if (coin !== null && o.side === 'sell' && compare(freeCoin(s, coin), size) < 0) {
      leave(o, 'coin_missing');
      continue;
    }
    const cloid = into.cloidOf(o.id);
    const seq = tx.next();
    const placed: PlacedOrder = {
      seq,
      // Everything the person does here comes after the copy, whatever the two clocks say.
      // The second it was placed at says whose a lent account is, so of that one only the day is taken over.
      placedAt: new Date(Math.min(shown ? o.placedAtMs : Math.floor(o.placedAtMs / DAY_MS) * DAY_MS, atMs, tx.now.getTime() - 1)),
      builderFee: null,
      parent: parent === null ? null : { cloid: parent, live: true },
      order: {
        venueOrderId: `${into.epoch}-${s.no}-${seq}`,
        venueClientOrderId: cloid,
        symbol,
        side: o.side,
        type: o.limit ? 'limit' : 'market',
        timeInForce: o.limit ? 'GTC' : 'IOC',
        price: o.price,
        amount: size,
        filled: ZERO,
        remaining: size,
        averagePrice: null,
        status: 'open',
        locked: ZERO,
        lockedAsset: o.side === 'sell' && coin !== null ? coin : ASSET,
        reduceOnly: o.closesOnly,
        cancelReason: null,
        origin: !o.closesOnly || o.trigger === null ? 'user' : o.kind === 'target' ? 'take_profit' : 'stop',
        originRef: null,
        ...(o.trigger === null
          ? {}
          : {
              trigger: {
                price: o.trigger,
                source: 'mark',
                role: o.kind === 'target' ? 'take_profit' : 'stop_loss',
                state: 'waiting',
                triggeredAt: null,
                failure: null,
              },
              parentClientOrderId: parent,
            }),
        ...(parent === null ? {} : { waitsForEntry: true }),
      },
    };
    s.orders.set(cloid, placed);
    tx.touched.add(cloid);
    const { side, kind, trigger, price, limit, closesOnly } = o;
    written.push({ id: cloid, symbol, side, kind, trigger, price, limit, size, closesOnly, placedAt: placed.placedAt, behind: parent });
  }
  return { left, orders: written };
}
