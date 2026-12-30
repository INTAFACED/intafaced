import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { feeOn, Prices, sameFee, worse } from './prices.js';
import { TheirMoney, type MoneyAs } from './their-money.js';
import { ALL, type Counts, type Fill, type Funding, type Market, type Order, type Run, type Tape, type Terms } from './types.js';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
const hourOf = (atMs: number): number => Math.round(atMs / HOUR_MS) * HOUR_MS;
const dayOf = (atMs: number): number => Math.floor(atMs / DAY_MS) * DAY_MS;
export const afterOf = ({ before, side, size }: Fill): Amount => (side === 'buy' ? before + size : before - size);
const isTurn = (before: Amount, after: Amount): boolean => before !== ZERO && after !== ZERO && before > ZERO !== after > ZERO;

interface Coin {
  readonly market: Market;
  readonly prices: Prices;
  readonly fills: readonly Fill[];
  readonly heldNow: Amount;
  readonly hourly: ReadonlyMap<number, Funding>;
  readonly daily: ReadonlyMap<number, Funding>;
  /** The trader's size summed up over the hours of a day, by day. Worked out when a run first asks for it. */
  readonly heldOver: Map<number, Amount>;
}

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
    coins.set(coin, {
      market,
      prices: new Prices(tape.bars.get(coin) ?? []),
      fills: fills.get(coin) ?? [],
      heldNow: tape.open.find((one) => one.coin === coin)?.size ?? ZERO,
      hourly: new Map(paid.filter(({ hours }) => hours === 1).map((row) => [hourOf(row.atMs), row])),
      daily: new Map(paid.filter(({ hours }) => hours > 1).map((row) => [dayOf(row.atMs), row])),
      heldOver: new Map(),
    });
  }
  return { tape, coins, fills: tape.fills.filter(({ coin }) => coins.has(coin)), theirMoney: new TheirMoney(tape.worth, tape.moves) };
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

/** External: the exchange lets nobody hold more than so many times their money. */
const LEVERAGE_MOST = 50n;
/** Of a position whose size nobody can work out. */
const NOTHING = { money: ZERO, worth: SCALE } as const;

interface Mine {
  readonly about: Coin;
  held: Amount;
  /** What the follower holds for one of the trader's: `money / worth`. Null while the trader is out of the market. */
  part: { readonly money: bigint; readonly worth: bigint } | null;
  /** False: the trader had this position before the follower came, and it is left alone until they are out of it. */
  follows: boolean;
  /** The newest price that is known, and since when. */
  price: Amount;
  pricedMs: number;
  /** What the position brought up to now. */
  brought: Amount;
  /** The follower's size summed up over the hours of a day whose funding is told in one line. */
  readonly days: Map<number, { size: Amount; hours: number }>;
}

/** Which costs count, all of them unless said, and who is told of each order. */
export interface Way {
  readonly counts?: Counts;
  readonly tell?: (order: Order) => void;
  readonly theirs?: MoneyAs;
  /** False: `worstFallInside` isn't worked out and says the same as `worstFall`. */
  readonly inside?: boolean;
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
  { counts = ALL, tell, theirs: moneyAs, inside: looksInside = true }: Way = {},
): Run {
  const { money, fromMs, untilMs, delayMs } = terms;
  const joins = !counts.start || terms.atStart === 'join';
  const lines = { trades: ZERO, exchangeFees: ZERO, appFees: ZERO, funding: ZERO, notOwed: ZERO };
  const mine = new Map<string, Mine>();
  /** Those of them that hold something. */
  const open = new Set<Mine>();
  const pricedBy = new Map<number, number>();
  const days: { atMs: number; worth: Amount }[] = [];
  let [orders, traded, closed, closedWithGain, tooSmall, limited, fundingUnknown] = [0, ZERO, 0, 0, 0, 0, 0];
  let stoppedAtMs: number | null = null;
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
      follows: joins || heldAt(about, fromMs) === ZERO,
      price: ZERO,
      pricedMs: Number.NEGATIVE_INFINITY,
      brought: ZERO,
      days: new Map(),
    };
    mine.set(coin, fresh);
    return fresh;
  };
  const cash = (): Amount => money + lines.trades - lines.exchangeFees - lines.appFees + lines.funding + lines.notOwed;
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

  /**
   * Before anything changes: how deep it can have been since the last look. Every open position at the worst price of its bars at once, from the
   * highest point there can have been, with every one at its best. In which order the prices came inside a bar nobody knows.
   */
  const lookInside = (atMs: number): void => {
    if (!looksInside || atMs <= seenMs) return;
    let [worst, best] = [cash(), cash()];
    for (const one of open) {
      const inside = one.about.prices.between(seenMs, atMs);
      const last = mark(one, atMs);
      const [low, high] = inside ? [min(inside.low, last), max(inside.high, last)] : [last, last];
      worst += mul(one.held, one.held > ZERO ? low : high, 'floor');
      best += mul(one.held, one.held > ZERO ? high : low, 'ceil');
    }
    seenMs = atMs;
    peakInside = max(peakInside, max(peak, best));
    if (open.size > 0) worstFallInside = max(worstFallInside, div(peakInside - worst, peakInside, 'ceil'));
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
    const price = counts.gap ? worse(middle, side, market.gapBps) : middle;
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
      if (one.brought + mul(one.held, price, 'floor') - exchangeFee - appFee > ZERO) closedWithGain += 1;
      one.brought = -mul(to, price, 'ceil');
    } else one.brought -= mul(change, price, 'ceil') + exchangeFee + appFee;
    one.held = to;
    if (to === ZERO) open.delete(one);
    else open.add(one);
    [one.price, one.pricedMs] = [middle, atMs];
    tell?.({ atMs, coin: market.coin, side, size: abs(change), price, after: to, fillId: like?.id ?? null });
    look(atMs);
  };

  const lotsOf = (size: Amount, { lotDecimals }: Market): Amount => {
    if (!counts.small) return size;
    const lot = SCALE / 10n ** BigInt(lotDecimals);
    return (size / lot) * lot;
  };

  /** Brings the follower's position to the same part of the trader's, as far as the smallest order and the limits let it. */
  const follow = (coin: string, { about, theirs, atMs, like, middleFor }: Step): void => {
    const one = stateOf(coin, about);
    if (one.part === null && theirs !== ZERO) {
      const [have, known] = [worthNow(atMs), theirMoney.at(atMs, moneyAs)];
      if (have <= ZERO || known <= ZERO) return;
      // Nobody holds that much with so little: money came that the record doesn't tell of. How much, nobody knows, so either nothing is copied or
      // the most that is possible.
      const least = mul(abs(theirs), like?.price ?? middleFor('buy'), 'ceil') / LEVERAGE_MOST;
      const isTold = known >= least;
      if (!isTold || !theirMoney.sure(atMs)) guessed += 1;
      one.part = isTold || moneyAs === 'least' ? { money: have * terms.share, worth: max(known, least) * SCALE } : NOTHING;
    }
    const { market } = about;
    let to = one.part ? lotsOf((theirs * one.part.money) / one.part.worth, market) : ZERO;
    if (theirs === ZERO) one.part = null;
    if (to === one.held) {
      if (to === ZERO && theirs !== ZERO && one.part !== NOTHING) tooSmall += 1;
      return;
    }
    const middle = middleFor(to > one.held ? 'buy' : 'sell');
    const grows = abs(to) > abs(one.held) || isTurn(one.held, to);
    if (counts.limits && grows) {
      let others = ZERO;
      for (const other of open) if (other !== one) others += mul(abs(other.held), mark(other, atMs), 'ceil');
      const have = worthNow(atMs);
      const room = max(ZERO, min(mul(terms.mostLeverage, have, 'floor') - others, mul(terms.mostPerMarket, have, 'floor')));
      const most = middle > ZERO ? lotsOf(div(room, middle, 'floor'), market) : ZERO;
      if (abs(to) > most) {
        limited += 1;
        const isSameSide = one.held !== ZERO && !isTurn(one.held, to);
        // A limit stops what is new. It never closes what is there.
        const size = isSameSide ? max(most, abs(one.held)) : most;
        to = to > ZERO ? size : -size;
        if (to === one.held) return;
      }
    }
    if (counts.small && to !== ZERO && mul(abs(to - one.held), middle) < terms.smallestOrder) {
      tooSmall += 1;
      // The trader is on the other side now: what is left of the old one goes, however small the new one would be.
      if (!isTurn(one.held, to)) return;
      to = ZERO;
    }
    trade(one, to, { market, middle, like, atMs });
  };

  const closeAll = (atMs: number): void => {
    for (const one of open) trade(one, ZERO, { market: one.about.market, middle: mark(one, atMs), like: null, atMs });
    if (cash() < ZERO) lines.notOwed -= cash();
  };

  const payDays = (beforeMs: number): void => {
    for (const one of mine.values())
      for (const [day, { size, hours }] of one.days) {
        if (day >= beforeMs) continue;
        one.days.delete(day);
        const { about } = one;
        const row = about.daily.get(day);
        let theirs = about.heldOver.get(day);
        if (theirs === undefined) {
          theirs = ZERO;
          for (let hour = day; hour < day + DAY_MS; hour += HOUR_MS) theirs += abs(heldAt(about, hour));
          about.heldOver.set(day, theirs);
        }
        if (!row || theirs === ZERO) fundingUnknown += hours;
        else {
          const paid = divFloor(row.amount * size, theirs);
          lines.funding += paid;
          if (one.held !== ZERO) one.brought += paid;
        }
      }
  };
  const payHour = (hourMs: number): void => {
    for (const one of open) {
      const { about } = one;
      const row = about.hourly.get(hourMs);
      if (row && row.size !== ZERO) {
        const paid = divFloor(row.amount * one.held, row.size);
        lines.funding += paid;
        one.brought += paid;
      } else if (about.daily.has(dayOf(hourMs))) {
        const day = one.days.get(dayOf(hourMs)) ?? { size: ZERO, hours: 0 };
        day.size += abs(one.held);
        day.hours += 1;
        one.days.set(dayOf(hourMs), day);
      } else fundingUnknown += 1;
    }
  };

  if (joins)
    for (const [coin, about] of coins) {
      const theirs = heldAt(about, fromMs);
      const price = theirs === ZERO ? null : (about.prices.last(fromMs)?.close ?? null);
      if (price !== null) follow(coin, { about, theirs, atMs: fromMs, like: null, middleFor: () => price });
    }

  let next = fills.findIndex(({ atMs }) => atMs >= fromMs);
  if (next < 0) next = fills.length;
  for (let hourMs = fromMs + HOUR_MS; hourMs <= untilMs; hourMs += HOUR_MS) {
    for (let fill = fills[next]; fill && fill.atMs + delayMs < hourMs; fill = fills[(next += 1)]) {
      const about = coins.get(fill.coin);
      if (!about || stoppedAtMs !== null) continue;
      const one = stateOf(fill.coin, about);
      const theirs = afterOf(fill);
      const turns = isTurn(fill.before, theirs);
      if (turns) one.part = null;
      if (!one.follows) {
        if (theirs !== ZERO && !turns) continue;
        one.follows = true;
        if (theirs === ZERO) continue;
      }
      const { atMs, price } = fill;
      const grows = turns || abs(theirs) > abs(fill.before);
      const before = orders;
      lookInside(atMs + delayMs);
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
    if (stoppedAtMs === null) {
      lookInside(hourMs);
      payDays(dayOf(hourMs));
      payHour(hourMs);
      const floor = counts.limits ? money - mul(money, terms.mostLoss, 'floor') : ZERO;
      if (worthNow(hourMs) <= max(floor, ZERO)) {
        payDays(Number.POSITIVE_INFINITY);
        closeAll(hourMs);
        stoppedAtMs = hourMs;
      }
      if (hourMs === untilMs) {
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
    worstFall,
    worstFallInside: max(worstFall, worstFallInside),
    guessed,
    grew,
    pricedBy,
    fundingUnknown,
    days,
  };
}

/** Rounded down also below zero, so a payment is never made smaller by it. */
function divFloor(a: bigint, b: bigint): bigint {
  const whole = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? whole - 1n : whole;
}
