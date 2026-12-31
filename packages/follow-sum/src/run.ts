import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { feeOn, Prices, sameFee, worse } from './prices.js';
import { mayOpen, mostOf, ownMoney, staysOf, STOP_MOST, takes } from './own-money.js';
import { TheirMoney, type MoneyAs, type Path } from './their-money.js';
import {
  ALL,
  type Counts,
  type Fill,
  type Funding,
  type MarginStep,
  type Market,
  type Order,
  type Run,
  type Tape,
  type Terms,
} from './types.js';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
const hourOf = (atMs: number): number => Math.round(atMs / HOUR_MS) * HOUR_MS;
const dayOf = (atMs: number): number => Math.floor(atMs / DAY_MS) * DAY_MS;
export const afterOf = ({ before, side, size }: Fill): Amount => (side === 'buy' ? before + size : before - size);
export const isTurn = (before: Amount, after: Amount): boolean => before !== ZERO && after !== ZERO && before > ZERO !== after > ZERO;

interface Coin {
  readonly market: Market;
  readonly prices: Prices;
  readonly fills: readonly Fill[];
  readonly heldNow: Amount;
  readonly hourly: ReadonlyMap<number, Funding>;
  readonly daily: ReadonlyMap<number, Funding>;
  readonly rates: ReadonlyMap<number, Amount>;
  /** The trader's size at each full hour of a day, by day. Worked out when a run first asks for it. */
  readonly heldOver: Map<number, ReadonlyMap<number, Amount>>;
}

/** What one of a market was worth at a moment: the price every run takes that ends then. Null: nothing is known from before it. */
export const priceAt = ({ coins }: Pick<Ready, 'coins'>, coin: string, atMs: number): Amount | null =>
  coins.get(coin)?.prices.last(atMs)?.close ?? null;

/** What every run over the same tape needs, worked out once. */
export interface Ready {
  readonly tape: Tape;
  readonly coins: ReadonlyMap<string, Coin>;
  /** Those that can be followed, in the order they were made. */
  readonly fills: readonly Fill[];
  readonly theirMoney: TheirMoney;
}

export function ready(tape: Tape): Ready {
  const by = <T extends { readonly coin: string }>(rows: readonly T[]): Map<string, T[]> => {
    const found = new Map<string, T[]>();
    for (const row of rows) {
      const list = found.get(row.coin);
      if (list) list.push(row);
      else found.set(row.coin, [row]);
    }
    return found;
  };
  const [fills, funding] = [by(tape.fills), by(tape.funding ?? [])];
  const coins = new Map<string, Coin>();
  for (const [coin, market] of tape.markets) {
    const paid = funding.get(coin) ?? [];
    const theirs = { fills: fills.get(coin) ?? [], heldNow: tape.open.find((one) => one.coin === coin)?.size ?? ZERO };
    coins.set(coin, {
      market,
      prices: new Prices(tape.bars.get(coin) ?? []),
      ...theirs,
      ...toldBy(paid, theirs),
      rates: tape.rates.get(coin) ?? new Map(),
      heldOver: new Map(),
    });
  }
  return { tape, coins, fills: tape.fills.filter(({ coin }) => coins.has(coin)), theirMoney: new TheirMoney(tape, pathOf(tape, coins)) };
}

/** Holding a coin itself, or one side of a prediction, is no futures position. */
export const isFuture = (coin: string): boolean => coin.includes(':') || !/[@/#+]/.test(coin);

/**
 * What all their futures brought up to a moment: what they paid and got for them, and what is open at the price of that moment. Where the prices of a
 * market aren't read, their own last trade there stands for them.
 */
function pathOf(tape: Tape, coins: ReadonlyMap<string, Coin>): Path {
  const paid = summed(
    (tape.funding ?? []).flatMap((row) => (row.hours > 1 ? overHours(row, coins.get(row.coin)) : [{ atMs: row.atMs, amount: row.amount }])),
  );
  const all = [...new Set([...tape.fills, ...tape.open].map(({ coin }) => coin))].filter(isFuture).map((coin) => {
    const fills = tape.fills.filter((fill) => fill.coin === coin);
    const heldNow = tape.open.find((one) => one.coin === coin)?.size ?? ZERO;
    const got = ({ side, size, price, fee }: Fill): Amount => (side === 'buy' ? -mul(size, price) : mul(size, price)) - fee;
    return {
      fills,
      heldNow,
      prices: coins.get(coin)?.prices ?? null,
      cash: summed(fills.map((fill) => ({ atMs: fill.atMs, amount: got(fill) }))),
    };
  });
  const known = new Map<number, Amount | null>();
  const look: Path = (atMs) => {
    if (tape.knownFromMs !== null && atMs < tape.knownFromMs) return null;
    let brought = paid(atMs);
    for (const { fills, heldNow, prices, cash } of all) {
      brought += cash(atMs);
      const held = heldAt({ fills, heldNow }, atMs + 1);
      if (held === ZERO) continue;
      // Never traded, and its prices aren't read: what it brought shows in the record as something that isn't explained.
      if (prices === null && fills.length === 0) continue;
      const price = prices ? prices.near(atMs, QUIET_MS) : ((fills.findLast((fill) => fill.atMs <= atMs) ?? fills[0])?.price ?? null);
      if (price === null) return null;
      brought += mul(held, price);
    }
    return brought;
  };
  return (atMs) => {
    const before = known.get(atMs);
    if (before !== undefined) return before;
    const now = look(atMs);
    known.set(atMs, now);
    return now;
  };
}

/** A line that tells of a whole day, put on its hours: by the rate of each, and where one isn't known by what they held at each. */
function overHours(
  { atMs, hours, amount }: Funding,
  coin: Coin | undefined,
): readonly { readonly atMs: number; readonly amount: Amount }[] {
  const held = coin ? [...overDay(coin, dayOf(atMs), Number.POSITIVE_INFINITY)].filter(([, size]) => size !== ZERO) : [];
  const byRate = held.flatMap(([hour, size]) => {
    const [rate, price] = [coin?.rates.get(hour), coin?.prices.near(hour, QUIET_MS) ?? null];
    return rate === undefined || price === null ? [] : [{ atMs: hour, amount: -mul(mul(size, price), rate) }];
  });
  const all = held.reduce((sum, [, size]) => sum + abs(size), ZERO);
  const placed = byRate.length === held.length ? byRate : held.map(([hour, size]) => ({ atMs: hour, amount: (amount * abs(size)) / all }));
  const rest = amount - placed.reduce((sum, one) => sum + one.amount, ZERO);
  return [...placed, { atMs: atMs + (hours - 1) * HOUR_MS, amount: rest }];
}

/** All of it up to and with a moment. */
function summed(rows: readonly { readonly atMs: number; readonly amount: Amount }[]): (atMs: number) => Amount {
  const sorted = [...rows].sort((a, b) => a.atMs - b.atMs);
  let all = ZERO;
  const upTo = sorted.map(({ amount }) => (all += amount));
  return (atMs) => {
    let [low, high] = [0, sorted.length];
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((sorted[middle]?.atMs ?? 0) <= atMs) low = middle + 1;
      else high = middle;
    }
    return upTo[low - 1] ?? ZERO;
  };
}

/** What the trader held just before a moment. */
export function heldAt({ fills, heldNow }: Pick<Coin, 'fills' | 'heldNow'>, atMs: number): Amount {
  let [low, high] = [0, fills.length];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((fills[middle]?.atMs ?? 0) < atMs) low = middle + 1;
    else high = middle;
  }
  const [older, newer] = [fills[low - 1], fills[low]];
  return newer ? newer.before : older ? afterOf(older) : heldNow;
}

/**
 * Which hour or which day each payment tells of. A line for a whole day is dated at its midnight, and when they held for one hour of that day only, it
 * looks like the payment of midnight: then it is the only line of the day, and at midnight they held something else.
 */
function toldBy(paid: readonly Funding[], theirs: Pick<Coin, 'fills' | 'heldNow'>): Pick<Coin, 'hourly' | 'daily'> {
  const lines = new Map<number, number>();
  for (const { atMs } of paid) lines.set(dayOf(atMs), (lines.get(dayOf(atMs)) ?? 0) + 1);
  const isDay = ({ atMs, hours, size }: Funding): boolean =>
    hours > 1 || (atMs === dayOf(atMs) && lines.get(atMs) === 1 && heldAt(theirs, atMs) !== size);
  return {
    hourly: new Map(paid.filter((row) => !isDay(row)).map((row) => [hourOf(row.atMs), row])),
    daily: new Map(paid.filter(isDay).map((row) => [dayOf(row.atMs), row])),
  };
}

/** The trader's size at each full hour of a day. Payments fall on full hours, and the line of the last day tells only of those up to the end. */
function overDay(coin: Pick<Coin, 'fills' | 'heldNow'>, day: number, untilMs: number): ReadonlyMap<number, Amount> {
  const held = new Map<number, Amount>();
  for (let hour = day; hour < day + DAY_MS && hour <= untilMs; hour += HOUR_MS) held.set(hour, heldAt(coin, hour));
  return held;
}
/** One size is as good as the other when they differ by less than this part, as a cut to whole lots makes it. */
const ALIKE = 50n;
/**
 * What somebody paid on a day that is told in one line, by what the trader paid. It says that only of who held the same part of the trader's size at
 * every hour: rates change from hour to hour, and nothing says which hour cost what. Null: they didn't.
 */
function shareOf(line: Amount, theirs: ReadonlyMap<number, Amount>, mine: ReadonlyMap<number, { readonly size: Amount }>): Amount | null {
  let [their, my, largest] = [ZERO, ZERO, ZERO];
  for (const size of theirs.values()) [their, largest] = [their + size, max(largest, abs(size))];
  for (const { size } of mine.values()) my += size;
  if (their === ZERO) return null;
  for (const [hour, size] of theirs) {
    const off = (mine.get(hour)?.size ?? ZERO) * their - my * size;
    if (abs(off) * ALIKE > abs(my) * largest) return null;
  }
  return divFloor(line * my, their);
}

/** What the exchange wants behind a position of this worth. Below it, for all of them together, it closes them by force. */
export const keepOf = ({ steps }: Pick<Market, 'steps'>, worth: Amount): Amount =>
  steps.reduce((most, { keep, less }) => max(most, mul(abs(worth), keep, 'ceil') - less), ZERO);
/** The most times their money somebody may hold in a position of this worth. */
export const mostTimes = ({ steps }: Pick<Market, 'steps'>, worth: Amount): Amount =>
  steps.reduce<MarginStep | undefined>((found, step) => (step.from <= worth || !found ? step : found), undefined)?.mostLeverage ?? SCALE;

/** What the exchange takes: whole lots, always the smaller one. */
export const wholeLots = (size: Amount, { lotDecimals }: Pick<Market, 'lotDecimals'>): Amount => {
  const lot = SCALE / 10n ** BigInt(lotDecimals);
  return (size / lot) * lot;
};

/** svc-trade takes no price that is more than this away from the middle (`ENTRY_BPS` there). */
const ENTRY_OFF = (3n * SCALE) / 1_000n;
const BPS = 10_000n;
/**
 * What an order can lose down to its stop, for each dollar of it: the way from the worst price it may take, and the fees of both ways. svc-trade
 * refuses what can lose more than the person's limit leaves, and reckons the same (`lossAtStop` in run-limits.ts).
 */
export const atStake = ({ stop, appFeeBps }: { readonly stop: Amount; readonly appFeeBps: Amount }, { exchangeFeeBps }: Market): Amount =>
  stop + ENTRY_OFF + divCeil(mul(exchangeFeeBps + appFeeBps, 2n * SCALE + ENTRY_OFF + stop, 'ceil'), BPS);
/** Whether somebody with a stop so far away can follow in this market. Whoever has none carries what the exchange does to them. */
export const holdsStop = (market: Pick<Market, 'margin' | 'steps'>, stop: Amount | null): boolean =>
  stop === null || (stop <= STOP_MOST && mostOf(market) !== ZERO);
/** What a dollar of an opening can take of the money at most: the worst price it may get, and the fee. */
export const perDollar = ({ appFeeBps }: Pick<Terms, 'appFeeBps'>, { exchangeFeeBps }: Market): Amount =>
  takes(SCALE + ENTRY_OFF, exchangeFeeBps + appFeeBps);
const grows = (held: Amount, to: Amount): boolean => abs(to) > abs(held) || isTurn(held, to);
/** A stop sells down to this much under its price (`TRADE_CLOSE_SLIPPAGE_BPS` of svc-trade). */
const CLOSE_OFF = SCALE / 10n;
/**
 * The least that something new is worth. The exchange judges a stop once it goes off, by the worst price it may sell at, and svc-trade opens nothing
 * whose stop would be too small by then. A short is worth more at its stop than today.
 */
export const leastNew = ({ smallestOrder, stop }: Pick<Terms, 'smallestOrder' | 'stop'>, to: Amount): Amount =>
  stop && to > ZERO ? div(smallestOrder, mul(SCALE - stop, SCALE - CLOSE_OFF, 'floor'), 'ceil') : smallestOrder;
/**
 * What of a copied size may be held: the person's limits and the exchange's stop what is new, and never close what is there. An order below the
 * smallest one isn't sent, unless it closes the whole position, and nothing is opened whose stop would be below it.
 */
export function sizeOf(
  {
    held,
    to: copied,
    middle,
    market,
    opened,
  }: {
    readonly held: Amount;
    readonly to: Amount;
    readonly middle: Amount;
    readonly market: Market;
    /** The dollars that `held` was opened for. */
    readonly opened: Amount;
  },
  {
    have: worth,
    others,
    left = () => null,
    terms,
    counts,
  }: {
    /** What all of theirs is worth. With a stop only what is their own of it (`ownMoney`). */
    readonly have: () => Amount;
    /** Everything else they hold, each at the price of now. With a stop at the price it was opened at. */
    readonly others: readonly { readonly worth: Amount; readonly market: Market }[];
    /** What new stops may still take before the person's limit, once all that are there are met. Null: nobody has to look at that. */
    readonly left?: () => Amount | null;
    readonly terms: Pick<Terms, 'money' | 'mostLeverage' | 'mostPerMarket' | 'smallestOrder' | 'stop' | 'appFeeBps'>;
    readonly counts: Pick<Counts, 'limits' | 'small'>;
  },
): { readonly to: Amount; readonly isLimited: boolean; readonly isTooSmall: boolean; readonly isByStops: boolean } {
  let [to, isLimited, isByStops] = [copied, false, false];
  if (counts.limits && grows(held, to)) {
    const have = worth();
    const all = others.reduce((sum, other) => sum + other.worth, ZERO);
    // The exchange has a limit of its own for each market: what the others need of the money can't stand behind this one as well.
    const bound = others.reduce((sum, other) => sum + div(other.worth, mostTimes(other.market, other.worth), 'ceil'), ZERO);
    const theExchange = mul(max(ZERO, have - bound), mostTimes(market, mul(abs(to), middle, 'ceil')), 'floor');
    // They said yes to so much of the money they named. What the copy earned on top doesn't raise that, and what it lost lowers it.
    const named = min(terms.money, have);
    const own = min(mul(terms.mostLeverage, named, 'floor') - all, mul(terms.mostPerMarket, named, 'floor'));
    const room = max(ZERO, min(own, theExchange));
    const had = held === ZERO || isTurn(held, to) ? ZERO : abs(held);
    // What the new stops may take is all that is left for them, so only so much may come on top.
    const more = terms.stop ? left() : null;
    const byStops =
      more === null || !terms.stop
        ? null
        : div(max(ZERO, more), atStake({ stop: terms.stop, appFeeBps: terms.appFeeBps }, market), 'floor');
    // Whoever has a stop follows with their own money alone.
    const mine = terms.stop
      ? mayOpen({
          own: min(have, mul(terms.mostLeverage, named, 'floor')),
          inUse: all + (had === ZERO ? ZERO : opened),
          here: had === ZERO ? ZERO : opened,
          most: mostOf(market),
        })
      : null;
    const forMoney = middle > ZERO ? div(room, middle, 'floor') : ZERO;
    const byLimits =
      mine === null || middle <= ZERO ? forMoney : min(forMoney, had + div(mine, mul(middle, perDollar(terms, market), 'ceil'), 'floor'));
    const at = middle > ZERO && byStops !== null ? min(byLimits, had + div(byStops, middle, 'floor')) : byLimits;
    const most = counts.small ? wholeLots(at, market) : at;
    if (abs(to) > most) {
      isLimited = true;
      isByStops = at < byLimits;
      const size = held !== ZERO && !isTurn(held, to) ? max(most, abs(held)) : most;
      to = to > ZERO ? size : -size;
      if (to === held) return { to, isLimited, isTooSmall: false, isByStops };
    }
  }
  // A turn is two orders: one out of the old side, and one into the new one, which has to be large enough by itself.
  const least = grows(held, to) ? leastNew(terms, to) : terms.smallestOrder;
  if (counts.small && to !== ZERO && mul(isTurn(held, to) ? abs(to) : abs(to - held), middle) < least)
    // The trader is on the other side now: what is left of the old one goes, however small the new one would be.
    return { to: isTurn(held, to) ? ZERO : held, isLimited, isTooSmall: true, isByStops };
  return { to, isLimited, isTooSmall: false, isByStops };
}

/** What of a position stays when a copy may go on with only this part of everything. What the exchange wouldn't take as an order of its own goes too. */
export function lessOf(
  held: Amount,
  stays: Amount,
  {
    market,
    price,
    terms,
  }: { readonly market: Pick<Market, 'lotDecimals'>; readonly price: Amount; readonly terms: Pick<Terms, 'smallestOrder'> },
): Amount {
  if (stays >= SCALE) return held;
  const size = wholeLots(mul(abs(held), stays, 'floor'), market);
  if (mul(size, price, 'floor') < terms.smallestOrder) return ZERO;
  return held > ZERO ? size : -size;
}

/** A market may be quiet for some hours: then it has no bar, and its last price still stands. After this long nobody knows it any more. */
const QUIET_MS = 3 * HOUR_MS;
/** So finely the way of the prices is cut to find where the money was too little. */
const CUTS = 1n << 20n;

/** External: nobody pays more than 4 percent of a position for an hour of holding it (Hyperliquid's page on funding, read 30 Dec 2026). */
const PAID_AT_MOST = SCALE / 25n;
/** External: the exchange lets nobody hold more than so many times their money. */
export const LEVERAGE_MOST = 50n;
/** What somebody holds for one of the trader's: `money / worth`. */
export interface Part {
  readonly money: bigint;
  readonly worth: bigint;
}
/** Of a position whose size nobody can work out. */
const NOTHING: Part = { money: ZERO, worth: SCALE };
/** The part of the whole once more came on top by another part. Both halves are cut alike when they grow too long, far behind the last digit of a size. */
export function joined(old: Part, more: Part, { before, after }: { readonly before: Amount; readonly after: Amount }): Part {
  const [had, came] = [abs(before), abs(after) - abs(before)];
  const [money, worth] = [had * old.money * more.worth + came * more.money * old.worth, old.worth * more.worth * abs(after)];
  const over = BigInt(Math.max(0, worth.toString(2).length - 512));
  return { money: money >> over, worth: worth >> over };
}

interface Stop {
  readonly size: Amount;
  readonly at: Amount;
  readonly sinceMs: number;
}
interface Mine {
  readonly about: Coin;
  held: Amount;
  /** What the follower holds for one of the trader's. Null while the trader is out of the market. */
  part: Part | null;
  /** By which part it was opened, or added to since money came to the trader or left them, and when that was worked out. */
  adds: (Part & { readonly atMs: number }) | null;
  /** False: the trader had this position before the follower came, and it is left alone until they are out of it. */
  follows: boolean;
  /** The newest price that is known, and since when. */
  price: Amount;
  pricedMs: number;
  /** The stops of its orders, the size of each above zero. They stay when it gets smaller, and go with the last of it. */
  stops: readonly Stop[];
  /** Up to here the prices have been held against them. */
  stopsMs: number;
  /** What was to be held after the last trade of theirs. Whoever holds less has lost it to a stop. */
  meant: Amount;
  /** The price when it was last looked at. */
  seen: Amount;
  /** What the position brought up to now. */
  brought: Amount;
  /** The dollars that what is held was opened for. */
  opened: Amount;
  /** Money of its own behind it, and what was paid for what is open, below zero for a short. */
  own: { readonly money: Amount; readonly cost: Amount } | null;
  /** The follower's size at the hours of a day whose funding is told in one line, and what the rate of that hour makes of it. */
  readonly days: Map<number, Map<number, { readonly size: Amount; readonly byRate: Amount | null; readonly atMost: Amount }>>;
}

/** The prices of one position since the last look. `surely`: the worst one of a bar that lies wholly inside that time. */
interface Inside {
  readonly one: Mine;
  readonly last: Amount;
  readonly worst: Amount;
  readonly best: Amount;
  readonly surely: Amount;
}

/** Which costs count, all of them unless said, and who is told of each order. */
export interface Way {
  readonly counts?: Counts;
  readonly tell?: (order: Order) => void;
  readonly theirs?: MoneyAs;
  /** Markets where each position has money of its own: true sets aside the least the exchange takes, and false lets all of it stand behind them. */
  readonly isAlone?: boolean;
  /** Whether a stop that perhaps was met counts as met. Left out: only where every price is at its worst. */
  readonly isMet?: boolean;
  /** What all that is open was worth when the stops left no room for all of an order: the least or the most of that moment. */
  readonly room?: 'least' | 'most';
}
interface Trade {
  readonly market: Market;
  /** The price between buyers and sellers. */
  readonly middle: Amount;
  /** The trader's trade it answers. */
  readonly like: Fill | null;
  readonly atMs: number;
}
interface Step extends Omit<Trade, 'market' | 'middle'> {
  readonly about: Coin;
  /** What the trader holds after it. */
  readonly theirs: Amount;
  readonly middleFor: (side: 'buy' | 'sell') => Amount;
}

/** Walks through the time once and trades as the follower would have. The same tape and terms always end the same. */
export function run(
  { coins, fills, theirMoney }: Ready,
  terms: Terms,
  { counts = ALL, tell, theirs: moneyAs = 'least', isAlone = false, isMet = counts.price === 'bad', room: roomAs }: Way = {},
): Run {
  const { money, fromMs, untilMs, delayMs } = terms;
  const joins = !counts.start || terms.atStart === 'join';
  const lines = { trades: ZERO, exchangeFees: ZERO, appFees: ZERO, funding: ZERO, byForce: ZERO };
  const mine = new Map<string, Mine>();
  /** Those of them that hold something. */
  const open = new Set<Mine>();
  const pricedBy = new Map<number, number>();
  const days: { atMs: number; worth: Amount }[] = [];
  let [orders, traded, closed, closedWithGain, tooSmall, limited, fundingUnknown] = [0, ZERO, 0, 0, 0, 0, 0];
  let [hoursHeld, hoursUnpriced, closedUnpriced] = [0, 0, 0];
  let stoppedAtMs: number | null = null;
  let hourAfterStop: Run['hourAfterStop'] = { took: ZERO, brought: ZERO };
  let forcedAtMs: number | null = null;
  let forcedPerhapsAtMs: number | null = null;
  let endedAloneAtMs: number | null = null;
  let fundingAtMost = ZERO;
  const untold = new Map<string, { coin: string; dayMs: number; hours: number }>();
  const isOver = (): boolean => stoppedAtMs !== null || forcedAtMs !== null;
  let [stopped, stoppedPerhaps, cutByStops] = [0, 0, 0];
  let [peak, peakInside, worstFall, worstFallInside, guessed] = [money, money, ZERO, ZERO, 0];
  const grew = { theirs: 0, copied: 0 };
  /** Up to here the prices of what is open have been looked through. */
  let seenMs = fromMs;

  const stateOf = (coin: string, about: Coin): Mine => {
    const known = mine.get(coin);
    if (known) return known;
    const fresh: Mine = {
      about,
      held: ZERO,
      part: null,
      adds: null,
      follows: joins || heldAt(about, fromMs) === ZERO,
      price: ZERO,
      pricedMs: Number.NEGATIVE_INFINITY,
      stops: [],
      stopsMs: fromMs,
      meant: ZERO,
      seen: ZERO,
      brought: ZERO,
      opened: ZERO,
      own: null,
      days: new Map(),
    };
    mine.set(coin, fresh);
    return fresh;
  };
  const cash = (): Amount => money + lines.trades - lines.exchangeFees - lines.appFees + lines.funding + lines.byForce;
  const mark = (one: Mine, atMs: number): Amount => {
    const known = one.about.prices.last(atMs);
    if (known && known.endMs > one.pricedMs) [one.price, one.pricedMs] = [known.close, known.endMs];
    return one.price;
  };
  const worthNow = (atMs: number): Amount => {
    let all = cash();
    for (const one of open) all += mul(one.held, mark(one, atMs), 'floor');
    return all;
  };

  const madeNow = (atMs: number): Amount => {
    let made = ZERO;
    for (const one of open) {
      const now = mul(abs(one.held), mark(one, atMs), 'floor');
      made += one.held > ZERO ? now - one.opened : one.opened - now;
    }
    return made;
  };
  /** What a copy may open something with. */
  const ownNow = (atMs: number): Amount => ownMoney({ worth: worthNow(atMs), made: madeNow(atMs) });

  /** What stands behind all positions that have no money of their own. */
  const shared = (): Amount => {
    let there = cash();
    for (const { own } of open) if (own) there += own.cost - own.money;
    return there;
  };
  type PriceOf = (one: Mine) => Amount;
  /** What there is with everything at these prices, and what the exchange wants to be there. */
  const behind = (priceOf: PriceOf): { readonly there: Amount; readonly wanted: Amount } => {
    let [there, wanted] = [shared(), ZERO];
    for (const one of open) {
      if (one.own) continue;
      const worth = mul(one.held, priceOf(one), 'floor');
      there += worth;
      wanted += keepOf(one.about.market, worth);
    }
    return { there, wanted };
  };
  const isTooLittle = (priceOf: PriceOf): boolean => {
    const { there, wanted } = behind(priceOf);
    return there < wanted;
  };

  /**
   * External: once the money left is less than what has to stand behind the positions, the exchange sells all of them at the market. If that comes too
   * late, its own vault takes them with everything that is left. So on the way from the last look to these prices it happened where the money was first
   * too little, and the worst end is that nothing stays.
   */
  const force = (to: PriceOf, atMs: number): void => {
    const on =
      (cut: bigint): PriceOf =>
      (one) =>
        one.seen + ((to(one) - one.seen) * cut) / CUTS;
    let [low, high] = [ZERO, CUTS];
    while (low < high) {
      const middle = (low + high) / 2n;
      if (isTooLittle(on(middle))) high = middle;
      else low = middle + 1n;
    }
    const there = on(high);
    for (const one of open) trade(one, ZERO, { market: one.about.market, middle: there(one), like: null, atMs });
    if (counts.price === 'bad' || cash() < ZERO) lines.byForce -= cash();
    forcedAtMs = atMs;
    look(atMs);
  };

  /** External: a position with money of its own is closed alone once too little of that is left, and at worst nothing of it comes back. */
  const endAlone = (one: Mine, to: Amount, atMs: number): void => {
    const { own, seen } = one;
    if (own === null) return;
    const at = (cut: bigint): Amount => seen + ((to - seen) * cut) / CUTS;
    const leftAt = (price: Amount): Amount => own.money + mul(one.held, price, 'floor') - own.cost;
    const isGone = (price: Amount): boolean => leftAt(price) < keepOf(one.about.market, mul(one.held, price, 'floor'));
    if (!isGone(to)) return;
    let [low, high] = [ZERO, CUTS];
    while (low < high) {
      const middle = (low + high) / 2n;
      if (isGone(at(middle))) high = middle;
      else low = middle + 1n;
    }
    const before = cash() + own.cost - own.money;
    trade(one, ZERO, { market: one.about.market, middle: at(high), like: null, atMs });
    if (counts.price === 'bad' || cash() < before) lines.byForce += before - cash();
    // It is left alone until the trader is out of it.
    [one.part, one.follows] = [null, false];
    endedAloneAtMs ??= atMs;
    look(atMs);
  };

  /**
   * Holds every bar that has ended against the stops, the nearest stop first. A stop was surely met in a bar that began after it was there, or ended
   * beyond it. In the bar in which it was placed the price can have been there before, and in the one in which the trader trades again (`isLast`) also
   * after that: then nobody knows. It fills at its own price, or at the first or the worst one beyond it.
   */
  const meetStops = (one: Mine, atMs: number, isLast = false): void => {
    if (one.stops.length === 0) return;
    const { market, prices } = one.about;
    const isLong = one.held > ZERO;
    const isBeyond = (price: Amount, stop: Stop): boolean => (isLong ? price <= stop.at : price >= stop.at);
    for (const bar of prices.through(one.stopsMs, atMs)) {
      const isEnded = bar.endMs <= atMs;
      if (!isEnded && !isLast) return;
      if (isEnded) one.stopsMs = bar.endMs;
      const deepest = isLong ? bar.low : bar.high;
      for (const stop of [...one.stops].sort((a, b) => (a.at === b.at ? 0 : a.at > b.at === isLong ? -1 : 1))) {
        if (one.held === ZERO || !isBeyond(deepest, stop)) break;
        const isAfter = bar.openMs >= stop.sinceMs;
        const isSure = isEnded && (isAfter || isBeyond(bar.close, stop));
        if (!isSure) stoppedPerhaps += 1;
        if (!isSure && !isMet) continue;
        const size = min(stop.size, abs(one.held));
        const middle = counts.price === 'bad' ? deepest : isAfter && isBeyond(bar.open, stop) ? bar.open : stop.at;
        const [before, last] = [one.stops, mark(one, atMs)];
        const { pricedMs } = one;
        stopped += 1;
        trade(one, one.held - (isLong ? size : -size), { market, middle, like: null, atMs });
        if (one.held === ZERO) {
          // It is left alone until the trader is out of it.
          [one.part, one.adds, one.follows] = [null, null, false];
          return;
        }
        [one.stops, one.price, one.pricedMs, one.seen] = [before.filter((other) => other !== stop), last, pricedMs, last];
      }
    }
  };
  /** By how much the worth of all that is open can have been another one at a moment: only a bar tells of it. */
  const offAt = (atMs: number): Amount =>
    [...open].reduce((all, { held, about }) => {
      const bar = about.prices.across(atMs, atMs + 1)?.[0];
      return bar ? all + mul(abs(held), bar.high - bar.low, 'ceil') : all;
    }, ZERO);
  /** What all stops together can take from here, with the fee of the way out. `closes`: it is closed first and at that price, before any stop of it. */
  const atStops = (closes: { readonly one: Mine; readonly at: Amount } | null): Amount => {
    let all = ZERO;
    for (const one of open) {
      const { held, price, about } = one;
      const stops = one === closes?.one ? [{ size: abs(held), at: closes.at }] : one.stops;
      let rest = abs(held);
      for (const { size, at } of stops) {
        const taken = min(size, rest);
        all += max(ZERO, mul(taken, held > ZERO ? price - at : at - price, 'ceil'));
        all += feeOn(mul(taken, at, 'ceil'), about.market.exchangeFeeBps + terms.appFeeBps);
        rest -= taken;
      }
    }
    return all;
  };

  /**
   * Before anything changes: how deep it can have been since the last look. Every open position at the worst price of its bars at once, from the
   * highest point there can have been, with every one at its best. In which order the prices came inside a bar nobody knows.
   *
   * By the same prices the exchange can have closed everything by force. It surely has where one position alone was too deep for that while all the
   * others stood at their best. Where it only can have, the worst end counts it, and nobody is told that it went well.
   */
  const lookInside = (atMs: number): void => {
    if (atMs <= seenMs || isOver()) return;
    const sinceMs = seenMs;
    seenMs = atMs;
    for (const one of open) meetStops(one, atMs);
    for (const one of open) {
      if (one.own === null) continue;
      const bars = one.about.prices.between(sinceMs, atMs);
      const last = mark(one, atMs);
      const range = counts.price === 'bad' ? bars : bars?.sure;
      endAlone(one, range ? (one.held > ZERO ? min(range.low, last) : max(range.high, last)) : last, atMs);
    }
    if (open.size === 0) return;
    const now = { there: shared(), wanted: ZERO };
    const worst = { there: now.there, wanted: ZERO };
    let best = now.there;
    const insides: Inside[] = [];
    const alone: Inside[] = [];
    for (const one of open) {
      const { market, prices } = one.about;
      const bars = prices.between(sinceMs, atMs);
      const last = mark(one, atMs);
      const [low, high] = bars ? [min(bars.low, last), max(bars.high, last)] : [last, last];
      const [sureLow, sureHigh] = bars?.sure ? [min(bars.sure.low, last), max(bars.sure.high, last)] : [last, last];
      const isLong = one.held > ZERO;
      const inside = { one, last, worst: isLong ? low : high, best: isLong ? high : low, surely: isLong ? sureLow : sureHigh };
      if (one.own) {
        alone.push(inside);
        continue;
      }
      const [nowWorth, worstWorth] = [mul(one.held, last, 'floor'), mul(one.held, inside.worst, 'floor')];
      now.there += nowWorth;
      now.wanted += keepOf(market, nowWorth);
      worst.there += worstWorth;
      worst.wanted += keepOf(market, worstWorth);
      best += mul(one.held, inside.best, 'floor');
      insides.push(inside);
    }
    const aloneAt = (which: 'best' | 'worst'): Amount =>
      alone.reduce(
        (all, { one, [which]: price }) => all + (one.own?.money ?? ZERO) + mul(one.held, price, 'floor') - (one.own?.cost ?? ZERO),
        ZERO,
      );
    const [bestAlone, worstAlone] = [aloneAt('best'), aloneAt('worst')];
    peakInside = max(peakInside, max(peak, best + bestAlone));
    worstFallInside = max(worstFallInside, min(SCALE, div(peakInside - worst.there - worstAlone, peakInside, 'ceil')));
    const by =
      (which: 'last' | 'worst' | 'best' | 'surely'): PriceOf =>
      (one) =>
        insides.find((inside) => inside.one === one)?.[which] ?? one.price;
    if (now.there < now.wanted) force(by('last'), atMs);
    else if (worst.there < worst.wanted) {
      const deepest = insides.find(({ one, surely }) => {
        let [there, wanted] = [shared(), ZERO];
        for (const other of insides) {
          there += mul(other.one.held, other.one === one ? surely : other.best, 'floor');
          // The least the exchange can have wanted behind the others: at their lowest price.
          wanted += keepOf(other.one.about.market, mul(other.one.held, other.one === one ? surely : min(other.best, other.worst), 'floor'));
        }
        return there < wanted;
      })?.one;
      if (deepest) force((one) => by(one === deepest ? 'surely' : 'best')(one), atMs);
      else if (counts.price === 'bad') force(by('worst'), atMs);
      else forcedPerhapsAtMs ??= atMs;
    }
    for (const { one, last } of [...insides, ...alone]) one.seen = last;
  };
  const look = (atMs: number): Amount => {
    const worth = worthNow(atMs);
    peak = max(peak, worth);
    worstFall = max(worstFall, div(peak - worth, peak, 'ceil'));
    return worth;
  };

  const trade = (one: Mine, to: Amount, { market, middle, like, atMs }: Trade): void => {
    const change = to - one.held;
    const side = change > ZERO ? 'buy' : 'sell';
    const price = worse(middle, side, (counts.gap ? market.gapBps : ZERO) + (like ? (terms.worseBps ?? ZERO) : ZERO));
    const dollars = mul(abs(change), price, 'half-up');
    const exchangeFee = counts.exchangeFee
      ? feeOn(dollars, market.exchangeFeeBps)
      : like
        ? sameFee(dollars, like.fee, mul(like.size, like.price))
        : ZERO;
    const appFee = counts.appFee ? feeOn(dollars, terms.appFeeBps) : ZERO;
    // Rounded against the follower at the last of eighteen digits.
    lines.trades -= mul(change, price, 'ceil');
    lines.exchangeFees += exchangeFee;
    lines.appFees += appFee;
    orders += 1;
    traded += dollars;
    const ends = one.held !== ZERO && (to === ZERO || isTurn(one.held, to));
    if (ends) {
      closed += 1;
      // On a turn one order ends a position and opens another one, and each of the two carries its own part of the fee.
      const fees = exchangeFee + appFee;
      const own = divCeil(fees * abs(one.held), abs(change));
      if (one.brought + mul(one.held, price, 'floor') - own > ZERO) closedWithGain += 1;
      one.brought = to === ZERO ? ZERO : -mul(to, price, 'ceil') - (fees - own);
    } else one.brought -= mul(change, price, 'ceil') + exchangeFee + appFee;
    if (terms.stop && counts.limits) {
      const before = to === ZERO || ends ? [] : one.stops;
      const more = abs(to) - (ends ? ZERO : abs(one.held));
      const away = mul(middle, terms.stop, 'floor');
      // Bars from before a position began say nothing about it.
      if (before.length === 0) one.stopsMs = atMs;
      one.stops = more > ZERO ? [...before, { size: more, at: to > ZERO ? middle - away : middle + away, sinceMs: atMs }] : before;
    }
    const more = abs(to) - (ends ? ZERO : abs(one.held));
    one.opened = more > ZERO ? (ends ? ZERO : one.opened) + mul(more, price, 'ceil') : divCeil(one.opened * abs(to), abs(one.held));
    one.own = isAlone && market.margin !== 'shared' ? setAside(one, to, { market, price }) : null;
    one.held = to;
    if (to === ZERO) open.delete(one);
    else open.add(one);
    [one.price, one.pricedMs, one.seen] = [middle, atMs, middle];
    tell?.({ atMs, coin: market.coin, side, size: abs(change), price, fee: exchangeFee + appFee, after: to, fillId: like?.id ?? null });
    look(atMs);
  };

  /** The least money the exchange takes behind a new position, and of an old one the same part as of its size. */
  const setAside = (
    { held, own }: Mine,
    to: Amount,
    { market, price }: { readonly market: Market; readonly price: Amount },
  ): Mine['own'] => {
    if (to === ZERO) return null;
    const isNew = own === null || isTurn(held, to) || held === ZERO;
    const kept = isNew ? { money: ZERO, cost: ZERO } : own;
    const had = isNew ? ZERO : held;
    if (abs(to) < abs(had)) return { money: (kept.money * to) / had, cost: (kept.cost * to) / had };
    const cost = mul(to - had, price, 'ceil');
    return { money: kept.money + div(abs(cost), mostTimes(market, abs(cost)), 'ceil'), cost: kept.cost + cost };
  };

  const lotsOf = (size: Amount, market: Market): Amount => (counts.small ? wholeLots(size, market) : size);

  /** Which part of the trader's position somebody takes who opens or adds now. Null: they have nothing left. */
  const partNow = (theirs: Amount, { atMs, like, middleFor }: Pick<Step, 'atMs' | 'like' | 'middleFor'>): Part | null => {
    // What the trader had just before their own trade is what they made it a part of.
    const whenMs = like ? like.atMs - 1 : atMs;
    const [have, known] = [worthNow(atMs), theirMoney.at(whenMs, moneyAs)];
    if (have <= ZERO) return null;
    // Nobody holds that much with so little, and whoever opened a position had money: some came that the record doesn't tell of. How much, nobody
    // knows, so either the most that is possible is copied or nothing.
    const least = mul(abs(theirs), like?.price ?? middleFor('buy'), 'ceil') / LEVERAGE_MOST;
    const isTold = known >= least;
    if (!isTold || !theirMoney.sure(whenMs)) guessed += 1;
    return isTold || moneyAs !== 'most' ? { money: have * terms.share, worth: max(known, least) * SCALE } : NOTHING;
  };

  /** Brings the follower's position to the same part of the trader's, as far as the smallest order and the limits let it. */
  const follow = (coin: string, { about, theirs, atMs, like, middleFor }: Step): void => {
    const one = stateOf(coin, about);
    if (one.part === null && theirs !== ZERO) {
      const part = partNow(theirs, { atMs, like, middleFor });
      if (part === null) return;
      one.part = part;
      one.adds = { ...part, atMs };
    } else if (one.part && one.part !== NOTHING && one.adds && like && abs(theirs) > abs(like.before)) {
      // What they add after money came is a part of all they have then. What they held before stays the part it was.
      if (theirMoney.changed(one.adds.atMs, atMs)) {
        const part = partNow(theirs, { atMs, like, middleFor });
        if (part && part !== NOTHING) one.adds = { ...part, atMs };
      }
      if (one.adds.money * one.part.worth !== one.part.money * one.adds.worth)
        one.part = joined(one.part, one.adds, { before: like.before, after: theirs });
    }
    const { market } = about;
    // A part of it is gone by a stop. That they make theirs smaller is no reason to buy it back.
    const isLost = like !== null && abs(one.held) < abs(one.meant) && abs(theirs) <= abs(like.before) && !isTurn(like.before, theirs);
    const copied = one.part ? lotsOf((theirs * one.part.money) / one.part.worth, market) : ZERO;
    const isKnown = one.part !== NOTHING;
    if (theirs === ZERO) one.part = null;
    if (copied === one.held || (isLost && grows(one.held, copied))) {
      one.meant = one.held;
      if (copied === ZERO && theirs !== ZERO && isKnown) tooSmall += 1;
      return;
    }
    const middle = middleFor(copied > one.held ? 'buy' : 'sell');
    const others = counts.limits && grows(one.held, copied) ? [...open].filter((other) => other !== one) : [];
    const { to, isLimited, isTooSmall, isByStops } = sizeOf(
      { held: one.held, to: copied, middle, market, opened: one.opened },
      {
        have: () => (terms.stop ? ownNow(atMs) : worthNow(atMs)),
        others: others.map((other) => ({
          worth: terms.stop ? other.opened : mul(abs(other.held), mark(other, atMs), 'ceil'),
          market: other.about.market,
        })),
        left: () => {
          const off = roomAs === undefined ? ZERO : roomAs === 'least' ? -offAt(atMs) : offAt(atMs);
          return (
            min(worthNow(atMs) + off, money) -
            (money - mul(money, terms.mostLoss, 'floor')) -
            atStops(isTurn(one.held, copied) ? { one, at: middle } : null)
          );
        },
        terms,
        counts,
      },
    );
    one.meant = to;
    if (isByStops) cutByStops += 1;
    if (isLimited) limited += 1;
    if (isTooSmall) tooSmall += 1;
    if (to === one.held) return;
    trade(one, to, { market, middle, like, atMs });
  };

  /** A copy holds less of everything where its own money no longer carries all of it. It goes on with the trader by the part it has then. */
  const fit = (atMs: number): void => {
    if (!terms.stop || !counts.limits || open.size === 0) return;
    let [inUse, worth] = [ZERO, ZERO];
    for (const one of open) [inUse, worth] = [inUse + one.opened, worth + mul(abs(one.held), mark(one, atMs), 'ceil')];
    const stays = staysOf({ booked: worthNow(atMs) - madeNow(atMs), inUse, worthNow: worth });
    if (stays >= SCALE) return;
    for (const one of [...open]) {
      const { market } = one.about;
      const to = lessOf(one.held, stays, { market, price: one.price, terms });
      if (to === one.held) continue;
      const theirs = heldAt(one.about, atMs - delayMs + 1);
      limited += 1;
      trade(one, to, { market, middle: one.price, like: null, atMs });
      one.meant = to;
      if (to === ZERO || theirs === ZERO) [one.part, one.adds, one.follows] = [null, null, theirs === ZERO];
      else one.part = { money: abs(to), worth: abs(theirs) };
    }
  };

  /** The most that all of it can lose, and can gain, within the hour after a moment. */
  const withinHour = (atMs: number): Run['hourAfterStop'] =>
    [...open].reduce(
      (all, one) => {
        const now = mark(one, atMs);
        const next = one.about.prices.between(atMs, atMs + HOUR_MS);
        if (!next) return all;
        const [worst, best] = one.held > ZERO ? [next.low, next.high] : [next.high, next.low];
        return {
          took: all.took + max(ZERO, mul(one.held, now - worst, 'ceil')),
          brought: all.brought + max(ZERO, mul(one.held, best - now, 'ceil')),
        };
      },
      { took: ZERO, brought: ZERO },
    );
  const closeAll = (atMs: number): void => {
    for (const one of open) {
      const middle = mark(one, atMs);
      if (atMs - one.pricedMs > QUIET_MS) closedUnpriced += 1;
      trade(one, ZERO, { market: one.about.market, middle, like: null, atMs });
    }
    if (cash() < ZERO) lines.byForce -= cash();
  };

  const heldOver = (about: Coin, day: number): ReadonlyMap<number, Amount> => {
    const known = about.heldOver.get(day);
    if (known) return known;
    const over = overDay(about, day, untilMs);
    about.heldOver.set(day, over);
    return over;
  };
  const paidFor = (one: Mine, amount: Amount): void => {
    lines.funding += amount;
    if (one.held !== ZERO) one.brought += amount;
    if (one.own) one.own = { ...one.own, money: one.own.money + amount };
  };
  const notTold = ({ about: { market } }: Mine, hourMs: number, atMost: Amount): void => {
    fundingUnknown += 1;
    fundingAtMost += atMost;
    const key = `${market.coin} ${dayOf(hourMs)}`;
    const day = untold.get(key) ?? { coin: market.coin, dayMs: dayOf(hourMs), hours: 0 };
    day.hours += 1;
    untold.set(key, day);
  };
  const payDays = (beforeMs: number): void => {
    for (const one of mine.values())
      for (const [day, hours] of one.days) {
        if (day >= beforeMs) continue;
        one.days.delete(day);
        const line = one.about.daily.get(day);
        const share = line ? shareOf(line.amount, heldOver(one.about, day), hours) : null;
        const byRate = [...hours.values()].reduce<Amount | null>(
          (all, now) => (all === null || now.byRate === null ? null : all + now.byRate),
          ZERO,
        );
        const paid = share ?? byRate;
        if (paid !== null) paidFor(one, paid);
        else for (const [hour, { atMost }] of hours) notTold(one, hour, atMost);
      }
  };
  /** The trader was out some seconds before the full hour and the follower wasn't yet: the last payment that is known counts, against them. */
  const payLate = ({ about, held }: Mine, hourMs: number): Amount | null => {
    if (heldAt(about, hourMs) !== ZERO) return null;
    for (let back = hourMs - HOUR_MS; back >= hourMs - DAY_MS; back -= HOUR_MS) {
      const row = about.hourly.get(back);
      if (row && row.size !== ZERO) return divFloor(-abs(row.amount * held), abs(row.size));
    }
    return null;
  };
  /** By the rate the exchange wrote down for everybody, at the price of that hour. An older price would be another amount. */
  const byRateOf = ({ about, held, price, pricedMs }: Mine, hourMs: number): Amount | null => {
    const rate = about.rates.get(hourMs);
    return rate === undefined || hourMs - pricedMs >= HOUR_MS ? null : divFloor(-held * price * rate, SCALE * SCALE);
  };
  const payHour = (hourMs: number): void => {
    for (const one of open) {
      const { about } = one;
      hoursHeld += 1;
      mark(one, hourMs);
      if (hourMs - one.pricedMs > QUIET_MS) hoursUnpriced += 1;
      const row = about.hourly.get(hourMs);
      const byRate = byRateOf(one, hourMs);
      const late = row || byRate !== null || about.daily.has(dayOf(hourMs)) ? null : payLate(one, hourMs);
      const atMost = mul(mul(abs(one.held), one.price, 'ceil'), PAID_AT_MOST, 'ceil');
      if (row && row.size !== ZERO) paidFor(one, divFloor(row.amount * one.held, row.size));
      else if (about.daily.has(dayOf(hourMs))) {
        const day = one.days.get(dayOf(hourMs)) ?? new Map<number, { size: Amount; byRate: Amount | null; atMost: Amount }>();
        one.days.set(dayOf(hourMs), day.set(hourMs, { size: one.held, byRate, atMost }));
      } else if (byRate !== null) paidFor(one, byRate);
      else if (late !== null) paidFor(one, late);
      else notTold(one, hourMs, atMost);
    }
  };

  if (joins)
    for (const [coin, about] of coins) {
      const theirs = heldAt(about, fromMs);
      const price = theirs === ZERO ? null : (about.prices.last(fromMs)?.close ?? null);
      if (price !== null) follow(coin, { about, theirs, atMs: fromMs, like: null, middleFor: () => price });
      else if (theirs !== ZERO) closedUnpriced += 1;
    }

  let next = fills.findIndex(({ atMs }) => atMs >= fromMs);
  if (next < 0) next = fills.length;
  for (let hourMs = fromMs + HOUR_MS; hourMs <= untilMs; hourMs += HOUR_MS) {
    for (let fill = fills[next]; fill && fill.atMs + delayMs < hourMs; fill = fills[(next += 1)]) {
      const about = coins.get(fill.coin);
      if (!about || isOver()) continue;
      const one = stateOf(fill.coin, about);
      const theirs = afterOf(fill);
      const turns = isTurn(fill.before, theirs);
      if (turns) one.part = null;
      /** Whoever came in the middle of a position of theirs, or was closed out of it by a stop, comes in with the next one. */
      const isIn = (): boolean => {
        if (one.follows) return true;
        one.follows = theirs === ZERO || turns;
        return turns;
      };
      if (!isIn()) continue;
      const { atMs, price } = fill;
      const grows = turns || abs(theirs) > abs(fill.before);
      const before = orders;
      lookInside(atMs + delayMs);
      if (isOver()) continue;
      meetStops(one, atMs + delayMs, true);
      if (!isIn()) continue;
      follow(fill.coin, {
        about,
        theirs,
        atMs: atMs + delayMs,
        like: fill,
        middleFor: (side) => {
          const got = about.prices.after({ price, side, tradedMs: atMs, delayMs, as: counts.price });
          pricedBy.set(got.barMs, (pricedBy.get(got.barMs) ?? 0) + 1);
          return got.price;
        },
      });
      if (grows) {
        grew.theirs += 1;
        if (orders > before) grew.copied += 1;
      }
    }
    lookInside(hourMs);
    if (!isOver()) {
      payDays(dayOf(hourMs));
      payHour(hourMs);
      const floor = counts.limits ? money - mul(money, terms.mostLoss, 'floor') : ZERO;
      if (open.size > 0 && isTooLittle((one) => mark(one, hourMs))) {
        payDays(Number.POSITIVE_INFINITY);
        force((one) => one.price, hourMs);
      } else if (worthNow(hourMs) <= max(floor, ZERO)) {
        payDays(Number.POSITIVE_INFINITY);
        if (hourMs < untilMs) hourAfterStop = withinHour(hourMs);
        closeAll(hourMs);
        // Whoever stayed can have stayed for longer than that hour. When the limit ends it then, up to the limit itself is left.
        hourAfterStop = { ...hourAfterStop, brought: max(hourAfterStop.brought, floor - cash()) };
        stoppedAtMs = hourMs;
      } else fit(hourMs);
      if (hourMs === untilMs && !isOver()) {
        payDays(Number.POSITIVE_INFINITY);
        closeAll(hourMs);
      }
    }
    const worth = look(hourMs);
    if (hourMs % DAY_MS === 0 || hourMs === untilMs) days.push({ atMs: hourMs, worth });
  }
  return {
    left: cash(),
    lines,
    orders,
    traded,
    closed,
    closedWithGain,
    tooSmall,
    limited,
    stoppedAtMs,
    hourAfterStop,
    forcedAtMs,
    forcedPerhapsAtMs,
    endedAloneAtMs,
    worstFall,
    worstFallInside: max(worstFall, worstFallInside),
    guessed,
    grew,
    pricedBy,
    stopped,
    stoppedPerhaps,
    cutByStops,
    hoursHeld,
    fundingUnknown,
    fundingAtMost,
    untold: [...untold.values()],
    hoursUnpriced,
    closedUnpriced,
    days,
  };
}

/** Rounded down also below zero, so a payment is never made smaller by it. */
function divFloor(a: bigint, b: bigint): bigint {
  const whole = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? whole - 1n : whole;
}
const divCeil = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;
