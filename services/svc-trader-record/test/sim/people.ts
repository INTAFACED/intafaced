/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import type { Random } from '../support/random.js';
import { DAY, DEX_COIN, FULL_COIN, HOUR, num, SPOT, str, Trader, UNPRICED, type Account } from '../support/trader.js';

const MINUTE = 60_000;
const MARKETS: Record<string, { px: number; digits: number; size: [number, number]; sizeDigits: number }> = {
  BTC: { px: 60_000, digits: 0, size: [100, 50_000], sizeDigits: 5 },
  ETH: { px: 3_000, digits: 1, size: [100, 100_000], sizeDigits: 4 },
  [DEX_COIN]: { px: 250, digits: 2, size: [100, 50_000], sizeDigits: 3 },
  [FULL_COIN]: { px: 4_000, digits: 1, size: [100, 50_000], sizeDigits: 4 },
  [UNPRICED]: { px: 100, digits: 2, size: [100, 5_000], sizeDigits: 3 },
  [SPOT]: { px: 20, digits: 3, size: [100, 20_000], sizeDigits: 2 },
};
export const COINS = Object.keys(MARKETS);

type Noise = (x: number) => number;
/** A line from one random point to the next. Mostly the next moment asked for lies between the same two, so those are kept. */
function noise(world: number, coin: string, layer: number): Noise {
  const seed = Math.imul(world ^ (coin.charCodeAt(0) * 7_919 + layer * 104_729), 0x9e3779b1);
  const at = (i: number): number => {
    let h = seed ^ Math.imul(i, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32 - 0.5;
  };
  let [known, from, to] = [NaN, 0, 0];
  return (x) => {
    const i = Math.floor(x);
    if (i !== known) {
      from = known === i - 1 ? to : at(i);
      to = at(i + 1);
      known = i;
    }
    return from + (to - from) * (x - i);
  };
}
/** Prices that go on without anybody in particular: everybody in a world trades at the same ones, and so the last of a day matters. */
export class Market {
  private readonly days = new Map<string, [string, string, string]>();
  /** By coin and minute. The same ones are asked for again and again. */
  private readonly raws = new Map<string, Map<number, number>>(COINS.map((coin) => [coin, new Map()]));
  private readonly prices = new Map<string, Map<number, bigint>>(COINS.map((coin) => [coin, new Map()]));
  /** Of days that aren't over: the lowest and highest price up to each five minutes. */
  private readonly ranges = new Map<string, [number, number][]>();
  private readonly noises: ReadonlyMap<string, Noise[]>;
  constructor(seed: number) {
    this.noises = new Map(COINS.map((coin) => [coin, [1, 2, 3].map((layer) => noise(seed, coin, layer))]));
  }

  /** The last trade up to a moment. There is one every minute. */
  private raw(coin: string, t: number): number {
    const minute = Math.floor(t / MINUTE);
    const known = this.raws.get(coin)!;
    let price = known.get(minute);
    if (price === undefined) known.set(minute, (price = this.rawAt(coin, minute * MINUTE)));
    return price;
  }
  private rawAt(coin: string, at: number): number {
    const { px } = MARKETS[coin]!;
    const [slow, middle, fast] = this.noises.get(coin) as [Noise, Noise, Noise];
    return px * (1 + 0.5 * slow(at / (5 * DAY))) * (1 + 0.1 * middle(at / (9 * HOUR))) * (1 + 0.04 * fast(at / (25 * MINUTE)));
  }
  text(coin: string, t: number): string {
    return str(num(this.raw(coin, t).toFixed(MARKETS[coin]!.digits)));
  }
  readonly price = (coin: string, t: number): bigint => {
    const minute = Math.floor(t / MINUTE);
    const known = this.prices.get(coin)!;
    let price = known.get(minute);
    if (price === undefined) known.set(minute, (price = num(this.text(coin, t))));
    return price;
  };

  /** The candles of the days up to a moment, as a server gives them that is at this moment. */
  candles(coin: string, t: number): { t: number; l: string; h: string; c: string }[] {
    if (!(coin in MARKETS)) return [];
    const today = Math.floor(t / DAY);
    return [...Array(200)].map((_, i) => {
      const day = today - 199 + i;
      const [l, h, c] = this.day(coin, day, Math.min(t, (day + 1) * DAY - 1));
      return { t: day * DAY, l, h, c };
    });
  }
  private day(coin: string, day: number, until: number): [string, string, string] {
    const whole = until === (day + 1) * DAY - 1;
    const key = `${coin} ${day}`;
    const known = whole ? this.days.get(key) : undefined;
    if (known) return known;
    const ranges = whole ? [] : (this.ranges.get(key) ?? this.ranges.set(key, []).get(key)!);
    const steps = Math.floor((until - day * DAY) / (5 * MINUTE));
    let [low, high] = ranges[Math.min(steps, ranges.length - 1)] ?? [Infinity, 0];
    for (let i = ranges.length; i <= steps; i++) {
      const price = this.rawAt(coin, day * DAY + i * 5 * MINUTE);
      if (price < low) low = price;
      if (price > high) high = price;
      if (!whole) ranges.push([low, high]);
    }
    const { digits } = MARKETS[coin]!;
    const out: [string, string, string] = [low.toFixed(digits), high.toFixed(digits), this.text(coin, until)];
    if (whole) this.days.set(key, out);
    return out;
  }
}

/** Somebody up to a moment, and how many of their calls that took. */
interface Known {
  readonly until: number;
  readonly trader: Trader;
  readonly calls: number;
}
type Call = readonly [name: string, args: readonly unknown[]];
const ACTIONS = new Set(
  'deposit withdraw send receive internalTransfer subAccount subAccountCoins between liquidation toVault fromVault earn reward genesis stake unstake activation crumbs trade'.split(
    ' ',
  ),
);

/** Somebody and all they do up to a last moment. What a server knows of them at an earlier one is the same, cut off there. */
export class Person {
  private readonly calls: Call[] = [];
  private referredFrom = Infinity;
  private readonly seen = new Map<number, Known>();
  /** Not long before the first moment somebody asks about. Later ones go on from there. */
  private start: Known | null = null;
  private readonly answers = new Map<number, Account>();
  readonly address: string;
  /** The first moment there is something of them. */
  readonly since: number;
  /** The venue no longer has their trades from before this moment. */
  forgotten = 0;
  /** The venue has only so many of their latest trades, and as many pieces of TWAP orders. */
  keeps = Infinity;
  /** So many of the things they signed the explorer still has. */
  private readonly explorerKeeps: number;

  /** Trades a market whose results are in no dollars: nothing of theirs can be signed yet. */
  get isForeign(): boolean {
    return this.calls.some(([name, args]) => name === 'trade' && args[1] === UNPRICED);
  }

  constructor(
    private readonly name: string,
    random: Random,
    private readonly market: Market,
    /** Around here the records are asked for, and there they do the most. */
    busyFrom: number,
    last: number,
    readonly rare: boolean,
    /**
     * Waits for one price, gets in there and out again where the fees are just covered, always with the same amount. What is missing of that
     * leaves the fewest traces.
     */
    readonly quiet: boolean,
  ) {
    this.explorerKeeps = random.chance(0.2) ? random.whole(1, 60) : 300;
    const trader = new Trader(name, last, market.price);
    this.address = trader.address;
    // A server is up to 30 hours behind.
    const early = busyFrom - 31 * HOUR;
    const note = new Proxy(trader, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown;
        if (typeof value !== 'function') return value;
        if (!ACTIONS.has(String(key))) return value.bind(target);
        return (...args: unknown[]) => {
          if (this.start === null && Number(args[0]) > early)
            this.start = { until: early, trader: trader.carriedOn(early), calls: this.calls.length };
          this.calls.push([String(key), args]);
          return value.apply(target, args) as unknown;
        };
      },
    });
    live(note, random, market, busyFrom, last, rare, quiet, (t) => (this.referredFrom = trader.referredFrom = t));
    this.since = Number(this.calls[0]![1][0]);
  }

  /** Somewhere in what they have done so far. */
  moment(t: number, part: number): number {
    return this.since + Math.floor((t - this.since) * part);
  }
  /** The most trades of one list they make within a while, up to a moment. The venue has to keep more than those, or nobody can follow. */
  busiest(t: number, within: number): number {
    const { fills, twaps } = this.at(t);
    return [fills.map((f) => f.time), twaps.map((s) => s.fill.time)].reduce(
      (most, times) => times.reduce((max, from, i) => Math.max(max, times.findLastIndex((x) => x < from + within) - i + 1), most),
      0,
    );
  }
  at(t: number): Trader {
    const known = this.seen.get(t);
    if (known) return known.trader;
    let from: Known | null = null;
    for (const one of [this.start, ...this.seen.values()])
      if (one !== null && one.until <= t && one.until > (from?.until ?? -Infinity)) from = one;
    const trader = from?.trader.carriedOn(t) ?? new Trader(this.name, t, this.market.price);
    trader.referredFrom = this.referredFrom;
    let calls = from?.calls ?? 0;
    for (; calls < this.calls.length && Number(this.calls[calls]![1][0]) <= t; calls++) {
      const [name, args] = this.calls[calls]!;
      (trader as any)[name](...args);
    }
    if (this.seen.size > 12) {
      this.seen.clear();
      this.answers.clear();
    }
    // Brings it up to that moment as well: funding is paid without anybody doing something.
    trader.explorerKeeps = this.explorerKeeps;
    const all = trader.shown();
    this.answers.set(t, this.forgotten === 0 ? all : { ...all, fills: all.fills.filter((f) => f.time >= this.forgotten) });
    this.seen.set(t, { until: t, trader, calls });
    return trader;
  }
  /** What there is to answer about them at a moment. Not to be changed. */
  account(t: number): Account | undefined {
    if (t < this.since) return undefined;
    this.at(t);
    const all = this.answers.get(t)!;
    return this.keeps === Infinity ? all : { ...all, fills: all.fills.slice(-this.keeps), twaps: all.twaps.slice(-this.keeps) };
  }
}

function live(
  trader: Trader,
  random: Random,
  market: Market,
  busyFrom: number,
  last: number,
  rare: boolean,
  quiet: boolean,
  refer: (t: number) => void,
): void {
  const { whole, chance, pick, spread, next } = random;
  const days = quiet ? whole(20, 45) : spread(2, 45);
  let t = busyFrom - days * DAY + whole(0, HOUR);
  const first = t;
  const steps = quiet ? whole(40, 90) : whole(4, 45);
  const pace = (days * DAY) / (steps * 1.3);
  const price = (coin: string): string => market.text(coin, t);
  const sizeOf = (coin: string): string => {
    const { size, sizeDigits } = MARKETS[coin]!;
    return str(num((spread(...size) / 10 ** sizeDigits).toFixed(sizeDigits)));
  };
  const usd = (low: number, high: number): string => (spread(low * 100, high * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  /** Not more than there is. */
  const upTo = (held: bigint, part: number): string | null => {
    const amount = (held * BigInt(Math.round(part * 100))) / 100n / num('0.01');
    return amount <= 0n ? null : str(amount * num('0.01'));
  };
  const coins = ['BTC', 'ETH', DEX_COIN, FULL_COIN].filter(() => chance(0.5));
  // Results in another coin than USDC: there is no file for them yet, and they are told so.
  if (rare && !quiet && chance(0.06)) coins.push(UNPRICED);
  if (coins.length === 0) coins.push('ETH');
  const [usesApp, usesSpot] = [chance(0.5), rare || chance(0.5)];
  const appBps = pick(['5', '2.7', '10', '3.4']);
  /** Gets out where the fees are just covered, again and again with the same amount. */
  const breakEven = quiet || chance(0.2);
  const lot = quiet ? 2 : pick([2, 4, 10]);
  const level = (): number => Math.round(Number(market.text('ETH', t)) / 200) / 10;
  const favourite = Math.round(Number(market.text('ETH', busyFrom)) / 200) / 10;
  let twap = 0;
  const trip = (): void => {
    // 0.045 percent of 4,000 is 1.80, which is what 1,999.10 and 2,000.90 lie apart.
    const k = level();
    const [low, high] = [str(num((1_999.1 * k).toFixed(2))), str(num((2_000.9 * k).toFixed(2)))];
    trader.trade(t, 'ETH', 'B', low, String(lot));
    t += whole(1, 90) * 1_000;
    trader.trade(t, 'ETH', 'A', high, String(lot));
  };

  if (chance(0.3) && !quiet) refer(t + whole(0, days * DAY));
  if (chance(0.2)) trader.activation(t);
  trader.deposit(t, usd(2_000, 100_000));
  while (t < last) {
    // Often only now and then, and more in the hours the records are asked for.
    const busy = t > busyFrom - 2 * HOUR;
    t += Math.max(1, Math.round(-Math.log(1 - next()) * (busy ? pick([2, 20, 60]) * MINUTE : pace)));
    if (t >= last) break;
    if (!busy && t > busyFrom - 2 * HOUR) t = busyFrom - 2 * HOUR + whole(0, HOUR);
    const what = next();
    if (quiet && (busy || what < 0.9)) {
      if (level() === favourite) trip();
    } else if (breakEven && trader.position('ETH') === 0n && what < 0.4) trip();
    else if (what < 0.55) {
      const coin = pick(coins);
      const held = trader.position(coin);
      const closing = held !== 0n && chance(0.5);
      const side = closing ? (held > 0n ? 'A' : 'B') : pick(['B', 'A'] as const);
      const how = {
        crossed: chance(0.75),
        resting: chance(0.3),
        ...(chance(0.8) ? { app: `0x${'4'.repeat(40)}` } : {}),
        ...(usesApp ? { appBps } : {}),
      };
      if (chance(0.06)) {
        twap++;
        const { sizeDigits } = MARKETS[coin]!;
        for (let n = whole(2, 8); n > 0 && t < last - MINUTE; n--, t += 30_000)
          trader.trade(t, coin, side, price(coin), str(BigInt(whole(100, 900)) * num((10 ** -sizeDigits).toFixed(sizeDigits))), { twap });
      } else if (chance(0.2)) for (let n = whole(2, 4); n > 0; n--) trader.trade(t, coin, side, price(coin), sizeOf(coin), how);
      else
        trader.trade(
          t,
          coin,
          side,
          price(coin),
          closing ? str(held < 0n ? -held : held) : sizeOf(coin),
          closing && chance(0.05) ? { liquidated: true } : { ...how, trigger: closing && chance(0.2) },
        );
    } else if (what < 0.68 && usesSpot) {
      const sale = chance(0.5) ? upTo(trader.hype(), chance(0.5) ? 1 : next()) : null;
      trader.trade(t, SPOT, sale === null ? 'B' : 'A', price(SPOT), sale ?? sizeOf(SPOT), { crossed: chance(0.8) });
    } else if (what < 0.74) trader.deposit(t, usd(10, 20_000));
    else if (what < 0.79) trader.withdraw(t, usd(10, 1_000));
    else {
      const some = usd(5, 3_000);
      const worth = (amount: string): string => (Number(amount) * Number(price(SPOT))).toFixed(2);
      const list: (() => unknown)[] = [
        () => trader.send(t, 'USDC', some, some, chance(0.2) ? 2 : 1, '0.0', pick(['0.0', '0.0', '1.003614', '0.001985'])),
        () => trader.receive(t, 'USDC', some, some, pick(['send', 'spotTransfer'] as const)),
        () => trader.internalTransfer(t, some, chance(0.5)),
        () => trader.subAccount(t, some, chance(0.5)),
        () => trader.between(t, some),
        () => {
          // Often all there is, and a fee in the same coin takes the rest of it.
          const gas = chance(0.4) ? '0.0004' : '0.0';
          const left = trader.hype() - num(gas);
          const amount = chance(0.4) && left > 0n ? str(left) : upTo(trader.hype(), 0.9);
          if (amount !== null && num(amount) <= left) trader.send(t, 'HYPE', amount, worth(amount), 1, gas);
        },
        // What is left of a coin and worth less than a dollar the venue sells just after midnight.
        () => {
          const midnight = (Math.floor(t / DAY) + 1) * DAY;
          if (trader.hype() !== 0n || midnight + 60 >= last || busy) return;
          trader.trade(t, SPOT, 'B', price(SPOT), '0.03');
          t = midnight + 60;
          trader.crumbs(t);
        },
        () => {
          const amount = upTo(trader.hype(), 0.6);
          if (amount !== null) trader.subAccountCoins(t, amount, worth(amount), true);
        },
        // Anybody can send anybody a coin that is worth nothing, or one that no list has.
        () => trader.receive(t, pick(['JUNK', 'WHAT']), String(whole(1, 90_000)), '0.0', 'spotTransfer'),
        () => usesSpot && trader.receive(t, 'HYPE', '35', worth('35')),
      ];
      const places: (() => unknown)[] = [
        () => trader.toVault(t, usd(100, 20_000)),
        // There and back with the same amount, which leaves the fewest traces when both ways are missing.
        () => {
          const back = (): void => void (t += whole(1, 600) * 1_000);
          const amount = upTo(trader.hype(), 0.5);
          const way = whole(0, 4);
          if (way === 0) {
            trader.toVault(t, some);
            back();
            trader.fromVault(t, some);
          } else if (way === 1) {
            trader.send(t, 'USDC', some, some);
            back();
            trader.receive(t, 'USDC', some, some);
          } else if (amount !== null && way === 4) {
            trader.subAccountCoins(t, amount, worth(amount), true);
            back();
            trader.subAccountCoins(t, amount, worth(amount), false);
          } else if (amount !== null && way === 2) {
            trader.stake(t, amount);
            back();
            trader.unstake(t, amount);
          } else if (amount !== null) {
            trader.send(t, 'HYPE', amount, worth(amount));
            back();
            trader.receive(t, 'HYPE', amount, worth(amount));
          }
        },
        () => {
          const amount = upTo(trader.inVault(), chance(0.5) ? 1 : next());
          if (amount !== null) trader.fromVault(t, amount);
        },
        () => trader.inVault() > num('10') && trader.earn(t, usd(1, 5_000)),
        () => {
          const amount = upTo(trader.inVault(), 0.5);
          if (amount !== null) trader.reward(t, 'vaultDistribution', amount);
        },
        () => trader.reward(t, pick(['rewardsClaim', 'vaultLeaderCommission'] as const), usd(1, 300)),
        () => trader.genesis(t, '125.5'),
        () => trader.liquidation(t),
        () => {
          const amount = upTo(trader.hype(), chance(0.3) ? 1 : next());
          if (amount !== null) trader.stake(t, amount);
        },
        () => {
          const amount = upTo(trader.inStaking(), chance(0.5) ? 1 : next());
          if (amount !== null) trader.unstake(t, amount);
        },
      ];
      pick(rare && chance(0.7) ? places : list)();
      // Two of a kind in one moment, as a payout or a batch makes them.
      if (rare && chance(0.1)) for (const usdc of [usd(1, 50), usd(1, 50)]) trader.reward(t, 'vaultLeaderCommission', usdc);
    }
  }
  if (first > last) throw new Error('nobody lives backwards');
}
