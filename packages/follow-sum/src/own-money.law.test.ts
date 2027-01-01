import { abs, div, max, min, mul, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { mayOpen, mostOf, ownMoney, staysOf, STOP_MOST, takes } from './own-money.js';
import { keepOf } from './run.js';
import type { Market } from './types.js';
import { $, dice } from './world.testkit.js';

/** `WORLDS` for a longer look: `WORLDS=200000 npx vitest run own-money.law`. */
const WORLDS = Number(process.env.WORLDS ?? 400);
/** svc-trade sells a stop at most this much under its price, and buys at most that much over it. */
const WORSE = SCALE / 10n;
/** So much worse than the middle an opening may fill. */
const ENTRY = (3n * SCALE) / 1_000n;
/** A bad day of funding: half a percent an hour, every hour, and always against the copy. */
const BAD_DAY = (12n * SCALE) / 100n;

interface Part {
  size: Amount;
  /** The dollars it was opened for. */
  opened: Amount;
  readonly stop: Amount;
}
interface Coin {
  readonly market: Market;
  price: Amount;
  isLong: boolean;
  parts: Part[];
}
/** What a mistake does to the rule. Each of them has to break the law, or the law looks at nothing. */
interface Planted {
  readonly times?: bigint;
  readonly farthest?: Amount;
  readonly isProfitOwn?: boolean;
  readonly takesAnyCoin?: boolean;
  readonly keepsAll?: boolean;
}

function marketOf(roll: (most: number) => number, coin: string, money: Amount): Market {
  const leverages = [50, 40, 25, 20, 10, 5, 3, 2].slice(roll(8));
  let [from, less] = [ZERO, ZERO];
  const steps = leverages.slice(0, 1 + roll(3)).map((leverage) => {
    const keep = SCALE / BigInt(2 * leverage);
    const last = steps0.at(-1);
    if (last) {
      from = last.from + (money * BigInt(1 + roll(300))) / 100n;
      less = last.less + mul(from, keep - last.keep, 'floor');
    }
    const step = { from, mostLeverage: BigInt(leverage) * SCALE, keep, less };
    steps0.push(step);
    return step;
  });
  steps0.length = 0;
  return { coin, lotDecimals: 4, exchangeFeeBps: $('4.5'), gapBps: ZERO, steps, margin: roll(10) === 0 ? 'own' : 'shared' };
}
const steps0: { from: Amount; mostLeverage: Amount; keep: Amount; less: Amount }[] = [];

/** One copy over a while, with everything against it that can be. Null: every stop was met before the exchange closed anything by force. */
function forcedIn(seed: number, planted: Planted = {}): string | null {
  const roll = dice(seed * 7_919 + 13);
  const part = (whole: Amount): Amount => (whole * BigInt(roll(1_001))) / 1_000n;
  const money = $(String(10 + roll(100_000)));
  const stopAway = max(SCALE / 100n, planted.farthest ?? (roll(3) === 0 ? STOP_MOST : part(STOP_MOST)));
  const coins: Coin[] = Array.from({ length: 1 + roll(7) }, (_, n) => ({
    market: marketOf(roll, `C${n}`, money),
    price: ($(String(1 + roll(90_000))) * SCALE) / $(String(1 + roll(50_000))),
    isLong: true,
    parts: [],
  }));
  let cash = money;
  const sizeOf = ({ parts }: Coin): Amount => parts.reduce((sum, { size }) => sum + size, ZERO);
  const openedOf = ({ parts }: Coin): Amount => parts.reduce((sum, { opened }) => sum + opened, ZERO);
  const madeBy = (coin: Coin): Amount => {
    const now = mul(sizeOf(coin), coin.price, 'floor');
    return coin.isLong ? now - openedOf(coin) : openedOf(coin) - now;
  };
  const made = (): Amount => coins.reduce((sum, coin) => sum + madeBy(coin), ZERO);
  const inUse = (): Amount => coins.reduce((sum, coin) => sum + openedOf(coin), ZERO);
  /** The exchange closes by force once less than this is left behind all of them. */
  const isForced = (): boolean =>
    coins.some(({ parts }) => parts.length > 0) &&
    cash + made() < coins.reduce((sum, coin) => sum + keepOf(coin.market, mul(sizeOf(coin), coin.price, 'ceil')), ZERO);
  const own = (): Amount => ownMoney({ worth: cash + made(), made: planted.isProfitOwn ? ZERO : made() });
  const fee = (dollars: Amount): Amount => takes(dollars, $('7')) - dollars;
  let funding = BAD_DAY;

  const opens = (coin: Coin): void => {
    if (coin.parts.length === 0) coin.isLong = roll(2) === 0;
    const most = planted.takesAnyCoin ? null : mostOf(coin.market);
    const free = mayOpen({ own: own() * (planted.times ?? 1n), inUse: inUse(), here: openedOf(coin), most });
    const worst = (coin.price * (coin.isLong ? SCALE + ENTRY : SCALE - ENTRY)) / SCALE;
    // Counted at the worst price it may get, and filled somewhere between that and the middle.
    const size = div(roll(2) ? free : part(free), takes(max(worst, coin.price), $('7')), 'floor');
    if (size <= ZERO) return;
    const price = roll(2) ? worst : coin.price;
    const opened = mul(size, price, 'ceil');
    cash -= fee(opened);
    const away = mul(coin.price, stopAway, 'floor');
    coin.parts.push({ size, opened, stop: coin.isLong ? coin.price - away : coin.price + away });
  };
  /** The nearest stop is met, and sold a tenth worse than its own price. */
  const meets = (coin: Coin, stop: Part): void => {
    const price = mul(stop.stop, coin.isLong ? SCALE - WORSE : SCALE + WORSE, 'floor');
    const dollars = mul(stop.size, price, 'floor');
    // What was opened together has one price at the exchange, and each part of it goes out by that.
    const [size, opened] = [sizeOf(coin), openedOf(coin)];
    const gone = (opened * stop.size) / size;
    cash += (coin.isLong ? dollars - gone : gone - dollars) - fee(dollars);
    const rest = coin.parts.filter((one) => one !== stop);
    const kept = opened - gone;
    const left = size - stop.size;
    coin.parts = rest.map((one) => ({ ...one, opened: (kept * one.size) / left }));
  };
  const holdsLess = (coin: Coin, kept: Amount): void => {
    const [size, opened, before] = [sizeOf(coin), openedOf(coin), madeBy(coin)];
    coin.parts = coin.parts
      .map((one) => ({ ...one, size: mul(one.size, kept, 'floor'), opened: mul(one.opened, kept, 'floor') }))
      .filter((one) => one.size > ZERO);
    const sold = mul(size - sizeOf(coin), coin.price, 'floor');
    const gone = opened - openedOf(coin);
    if (before !== ZERO || sold > ZERO) cash += (coin.isLong ? sold - gone : gone - sold) - fee(sold);
  };
  /** The copy looks at its money, as it does all day. */
  const looks = (): void => {
    const worthNow = coins.reduce((sum, coin) => sum + mul(sizeOf(coin), coin.price, 'ceil'), ZERO);
    const stays = planted.keepsAll ? SCALE : staysOf({ booked: planted.isProfitOwn ? cash + made() : cash, inUse: inUse(), worthNow });
    if (stays < SCALE) for (const coin of coins) holdsLess(coin, stays);
  };
  const nearest = ({ parts, isLong }: Coin): Part | undefined =>
    [...parts].sort((a, b) => (a.stop === b.stop ? 0 : a.stop > b.stop === isLong ? -1 : 1))[0];
  /** To the last price before the nearest stop. */
  const toTheStop = (coin: Coin): void => {
    const near = nearest(coin);
    if (near) coin.price = coin.isLong ? near.stop + 1n : near.stop - 1n;
  };
  const pays = (): void => {
    if (inUse() <= own()) funding = BAD_DAY;
    const now = part(funding);
    funding -= now;
    cash -= coins.reduce((sum, coin) => sum + mul(mul(sizeOf(coin), coin.price, 'ceil'), now, 'ceil'), ZERO);
  };
  const where = (what: string): string =>
    `seed ${seed}, ${what}: ${coins.map(({ isLong, parts }) => `${isLong ? 'long' : 'short'} ${parts.length}`).join(', ')}`;

  for (let turn = 0; turn < 12; turn += 1) {
    for (const coin of coins) {
      if (roll(2)) opens(coin);
      // The trader makes theirs smaller. The stops stay where they are.
      if (roll(6) === 0 && coin.parts.length > 0) {
        holdsLess(coin, (SCALE * BigInt(1 + roll(99))) / 100n);
      }
      // For it or against it, and never past a stop here.
      const near = nearest(coin);
      const up = (coin.price * BigInt(1_000 + roll(roll(4) === 0 ? 4_000 : 300))) / 1_000n;
      const down = (coin.price * BigInt(1_000 - roll(roll(4) === 0 ? 900 : 200))) / 1_000n;
      const to = roll(2) ? up : down;
      coin.price = !near ? to : coin.isLong ? max(to, near.stop + 1n) : min(to, near.stop - 1n);
      if (isForced()) return where('on the way');
    }
    looks();
    if (roll(3) === 0) pays();
    if (isForced()) return where('after funding');
    looks();
    if (roll(3) !== 0 && turn < 11) continue;
    // Everything turns against it in the same moment, on the worst day, and one stop after the other is met.
    for (const coin of coins) toTheStop(coin);
    if (isForced()) return where('all of them before their stops');
    pays();
    if (isForced()) return where('all of them before their stops, after funding');
    const isWhole = roll(2) === 0;
    for (let met = 0; isWhole || met < 3; met += 1) {
      const open = coins.filter(({ parts }) => parts.length > 0);
      const coin = open[roll(Math.max(1, open.length))];
      const stop = coin && nearest(coin);
      if (!coin || !stop) break;
      meets(coin, stop);
      if (isForced()) return where('beside a stop that sold a tenth worse');
      toTheStop(coin);
      if (isForced()) return where('after a stop, before the next one');
    }
  }
  return null;
}
/** The first market in which something is closed by force. */
function firstForced(worlds: number, planted?: Planted): string | null {
  for (let seed = 1; seed <= worlds; seed += 1) {
    const forced = forcedIn(seed, planted);
    if (forced) return forced;
  }
  return null;
}

// Catches: a copy that the exchange closes by force before its stop, by whatever door: a profit that falls away, several coins in one pot, a step of the
// exchange's own table, a stop that sells worse, or funding.
it('meets every stop before the exchange closes anything by force, whatever all coins do together', () => {
  expect(firstForced(WORLDS)).toBeNull();
});

it.each<[string, Planted]>([
  ['twice its own money', { times: 2n }],
  ['a stop three quarters away', { farthest: (3n * SCALE) / 4n }],
  ['a profit on paper as its own', { isProfitOwn: true }],
  ['coins with less than five times', { takesAnyCoin: true }],
  ['everything kept when funding took the money', { keepsAll: true }],
])('would see it with %s', (_what, planted) => {
  expect(firstForced(3_000, planted)).toMatch(/^seed/);
});

it('counts what is lost on paper as gone, and what is won there as not there yet', () => {
  expect(ownMoney({ worth: $('150'), made: $('50') })).toBe($('100'));
  expect(ownMoney({ worth: $('80'), made: $('-20') })).toBe($('80'));
  expect(ownMoney({ worth: $('-3'), made: $('-103') })).toBe(ZERO);
  expect(abs(mayOpen({ own: $('100'), inUse: $('130'), here: ZERO, most: null }))).toBe(ZERO);
});
