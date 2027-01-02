import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { add, dec, roundScaled, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Statement } from '../../plug/money';
import { cost, d, fill, iso, none, passed } from './month.testkit';
import { movedOf, type Lists, type Moved } from './moved';
import { edgesSince, monthsOf, pinnedIn, pinsOf, withSavings } from './months';
import { isToldAgain } from './months-again';
import { atTheirTime } from './months-unseen';
import { driftOf, madeOf, NOTHING, pastOf } from './past';

/** Everything here is from 2026, and a date from another year is written with its year. */
beforeEach(() => void vi.setSystemTime(Date.UTC(2026, 11, 31, 12)));
afterEach(() => void vi.useRealTimers());

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const cents = (value: Scaled) => str(roundScaled(value, 2));
/** The same numbers every time. */
function dice(seed: number) {
  let now = seed * 2_654_435_761;
  return () => {
    now = (Math.imul(now ^ (now >>> 15), 2_246_822_519) + 0x9e3779b9) | 0;
    return ((now ^ (now >>> 13)) >>> 0) / 4_294_967_296;
  };
}
const amount = (value: number, digits: number) => d(value.toFixed(digits));
/** The same question has the same answer, so it is worked out once. */
function once<K, V>(of: (key: K) => V): (key: K) => V {
  const known = new Map<K, V>();
  return (key) => {
    let is = known.get(key);
    if (is === undefined) known.set(key, (is = of(key)));
    return is;
  };
}
const isoOnce = once(iso);

interface Booked {
  readonly at: number;
  readonly dollars: Scaled;
  readonly coins: Scaled;
  /** What trading futures made of it, and how the trade that is open changed. */
  readonly made: Scaled;
  readonly size: Scaled;
}
const OPENED = Date.UTC(2026, 9, 3, 9, 12);
/** Somebody who always has a trade open and some coins, from October until March: what they had at any moment is known to the last digit. */
const lived = once((seed: number) => {
  const roll = dice(seed);
  const wave = [roll() * 9, 3 + roll() * 5, roll() * 9, 17 + roll() * 20] as const;
  const cost = (base: number) => (at: number) =>
    amount(base * (1 + 0.2 * Math.sin(at / DAY / wave[1] + wave[0]) + 0.05 * Math.sin(at / HOUR / wave[3] + wave[2])), 3);
  const [future, coin] = [cost(60 + roll() * 100), cost(20 + roll() * 30)];
  const lists: { -readonly [K in keyof Lists]: Lists[K] } = { ...none, fills: [], funding: [], arrivals: [] };
  const booked: Booked[] = [];
  const NOW = Date.parse('2026-12-24T00:00:00Z');
  const deal = (symbol: string, side: 'buy' | 'sell', size: Scaled, price: Scaled, at: number, made: string | null) => {
    const fee = amount(0.01 + roll(), 6);
    lists.fills = [...lists.fills, { ...fill(symbol, side, str(size), str(price), (NOW - at) / DAY, made, str(fee)), builderFee: '0' }];
    return fee;
  };
  const came = (at: number, dollars: Scaled) => {
    lists.arrivals = [
      ...lists.arrivals,
      { arrivalId: `1:0x${at.toString(16)}`, kind: 'deposit', asset: 'USDC-PERP', amount: str(dollars), arrivedAt: iso(at) },
    ];
    booked.push({ at, dollars, coins: ZERO, made: ZERO, size: ZERO });
  };
  came(OPENED, amount(500 + roll() * 90_000, 6));
  let owns = ZERO;
  for (let at = OPENED + HOUR; at < Date.UTC(2027, 2, 6); at += Math.floor((0.4 + roll() * 3) * DAY)) {
    const what = roll();
    if (what < 0.15) came(at, amount(roll() * 900, 6));
    else if (what < 0.55) {
      const size = amount(0.01 + roll(), 2);
      const price = coin(at);
      const sells = owns > size && roll() < 0.4;
      const fee = deal('HYPE-USDC', sells ? 'sell' : 'buy', size, price, at, null);
      owns = sells ? sub(owns, size) : add(owns, size);
      booked.push({
        at,
        dollars: sub(sells ? times(size, price) : -times(size, price), fee),
        coins: sells ? -size : size,
        made: ZERO,
        size: ZERO,
      });
    } else {
      // a trade that only grows: nothing is made by it but what the price does
      const size = amount(0.1 + roll() * 3, 2);
      const fee = deal('SOL-PERP', 'buy', size, future(at), at, '0');
      booked.push({ at, dollars: ZERO, coins: ZERO, made: sub(-times(size, future(at)), fee), size });
    }
  }
  // Booked from old to new. What all of them came to by each one is added up once, and not from the first day on for every moment.
  const totals = { dollars: [ZERO], coins: [ZERO], made: [ZERO], size: [ZERO] };
  for (const one of booked)
    for (const of of ['dollars', 'coins', 'made', 'size'] as const) totals[of].push(add(totals[of].at(-1)!, one[of]));
  /** How many of them there were by then. */
  const until = once((at: number) => {
    let [low, high] = [0, booked.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (booked[middle]!.at <= at) low = middle + 1;
      else high = middle;
    }
    return low;
  });
  const total = (at: number, of: keyof typeof totals) => totals[of][until(at)]!;
  const made = once((at: number) => add(total(at, 'made'), times(total(at, 'size'), future(at))));
  const dollars = once((at: number) => add(total(at, 'dollars'), made(at)));
  const coins = once((at: number) => total(at, 'coins'));
  const worth = once((at: number) => add(dollars(at), times(coins(at), coin(at))));
  const point = once((at: number) => ({ at: isoOnce(at), value: str(made(at)) }));
  const movedUntil = once((now: number) => {
    const fills = lists.fills.filter((one) => Date.parse(one.filledAt) <= now);
    return movedOf({ ...lists, fills, arrivals: lists.arrivals.filter((one) => Date.parse(one.arrivedAt) <= now) });
  });
  return { coin: once(coin), dollars, coins, worth, point, movedUntil };
});
interface Fee {
  readonly at: number;
  readonly took: string;
  readonly told: boolean;
}
/**
 * One of them, as an exchange tells of them. `midnights`: it keeps a point at midnight itself, as our own does. Without it there is a point every four
 * hours for thirty days, and one a week before.
 */
function somebody(seed: number, midnights: boolean) {
  const { coin, dollars, coins, worth, point, movedUntil } = lived(seed);
  const record = (now: number) => {
    const at = new Set([OPENED - MINUTE, OPENED, now]);
    for (let t = OPENED + 7 * DAY; t < now; t += 7 * DAY) at.add(t);
    for (let t = OPENED + 97 * MINUTE; t < now; t += 4 * HOUR) if (t > now - 30 * DAY) at.add(t);
    if (midnights) for (let t = Date.UTC(2026, 9, 4); t <= now; t += DAY) at.add(t);
    return [...at].sort((a, b) => a - b).map(point);
  };
  /** What lies in the wallet: 2 ETH since the first day, less what the network took of them. An ETH costs here what the other coin does. */
  const gasLeft = (fees: readonly Fee[], at: number) => sub(d('2'), sumOf(fees.filter((one) => one.at <= at).map((one) => d(one.took))));
  /** As the page counts it. `fees`: what the wallet paid the network, each told or not. `found`: money that lay there from the first day, and that no list tells the coming of. `silent`: a place didn't answer. */
  const read = (
    now: number,
    kept: KeptMonths,
    more: { readonly found?: Scaled; readonly silent?: string; readonly fees?: readonly Fee[]; readonly saves?: Saves } = {},
  ) => {
    const { fees } = more;
    const ago = (at: number) => (Date.parse('2026-12-24T00:00:00Z') - at) / DAY;
    const paid = fees?.filter((one) => one.at <= now) ?? [];
    const inWallet = movedOf({
      ...none,
      passed: fees ? [passed('in', 'ETH', '2', ago(OPENED), '0xeth')] : [],
      costs: paid.map((one, k) => cost(`0x${k}`, one.took, ago(one.at), one.told ? {} : { amount: null })),
    });
    const saves = more.saves && now >= more.saves.at ? more.saves : null;
    const moved = [...movedUntil(now), ...inWallet, ...(saves ? [saves.came] : [])];
    const line = record(now);
    const end = dec(line.at(-1)!.value)!;
    const has = [
      { where: 'trading' as const, asset: 'USDC', amount: dollars(now) },
      { where: 'trading' as const, asset: 'HYPE', amount: coins(now) },
      ...(fees ? [{ where: 'wallet' as const, asset: 'ETH', amount: gasLeft(fees, now) }] : []),
      ...(more.found ? [{ where: 'wallet' as const, asset: 'USDC', amount: more.found }] : []),
      ...(saves ? [{ where: 'savings' as const, asset: 'USDC', amount: add(saves.put, saves.made(now)) }] : []),
    ];
    const pins = pinsOf(kept);
    const price = (asset: string, at: number) => pins.price(asset, at) ?? (asset === 'HYPE' || asset === 'ETH' ? coin(at) : null);
    const past = pastOf({
      now,
      has,
      worth: sumOf([
        worth(now),
        saves ? add(saves.put, saves.made(now)) : ZERO,
        more.found ?? ZERO,
        fees ? times(gasLeft(fees, now), coin(now)) : ZERO,
      ]),
      made: pinnedIn(madeOf([line]), pins, end),
      moved,
      drift: driftOf(dollars(now), { at: -Infinity, worth: ZERO, made: end }, moved, ZERO),
      known: [],
      price,
      end,
      keptAt: [...pins.made.keys()],
    });
    if ('why' in past) throw new Error(past.why);
    const left = more.silent ? { partial: true as const, note: more.silent } : {};
    const opening = Date.parse(kept.opening?.at ?? iso(past.moments[0]!.t));
    const edges = edgesSince(opening, now).map((at) => ({ at, made: more.saves?.made(at) ?? ZERO }));
    const counted = saves ? withSavings(past, saves.made(now), edges) : past;
    return monthsOf({ ...counted, ...left, costs: { coins: fees ? ['HYPE', 'ETH'] : ['HYPE'], price } }, kept);
  };
  /** With what the wallet paid the network: what they really had. */
  const had = (at: number, fees: readonly Fee[]) => cents(add(worth(at), times(gasLeft(fees, at), coin(at))));
  return { read, worth, had };
}

/** Our service: it only adds, and only what goes on from what stands. */
function keeping(kept: KeptMonths, next: ReturnType<typeof monthsOf>['next']): KeptMonths {
  if (!next) return kept;
  const months = [...kept.months];
  for (const one of next.months) if (one.id > (months.at(-1)?.id ?? '')) months.push(one);
  return { opening: kept.opening ?? next.opening, months };
}
const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees', 'rounding', 'corrected'] as const;
const IN_CENTS = /^-?\d+(\.\d{1,2})?$/;
/** Every line of every statement is looked at. `expect` is only asked for one that doesn't hold, because asking takes longer than the sum itself. */
function addUp(all: readonly Statement[]) {
  for (const one of all) {
    const end = str(sumOf([one.start, ...LINES.map((line) => one[line] ?? '0')].map(d)));
    if (end !== one.end) expect(end, one.name).toBe(one.end);
    for (const line of ['start', 'end', ...LINES] as const)
      if (!IN_CENTS.test(one[line] ?? '0')) expect(one[line] ?? '0').toMatch(IN_CENTS);
  }
  for (let k = 1; k < all.length; k++) {
    const [older, newer] = [all[k]!, all[k - 1]!];
    if (older.end !== newer.start || older.to !== newer.from) expect([older.end, older.to]).toEqual([newer.start, newer.from]);
  }
}
/** What somebody put into savings, and what it had made by any moment. */
interface Saves {
  readonly at: number;
  readonly put: Scaled;
  readonly made: (at: number) => Scaled;
  readonly came: Moved;
}
const NOTHING_KEPT: KeptMonths = { opening: null, months: [] };
/** 31 December, 08:00 in Bali: from here the exchange's record has only one point a week for the end of November. */
const COARSER = Date.UTC(2026, 11, 31);
const NEW_YEAR = Date.UTC(2027, 0, 1);
const LOOKS = [
  Date.UTC(2026, 11, 5, 7, 3),
  COARSER - MINUTE,
  COARSER,
  COARSER + MINUTE,
  NEW_YEAR - 1_000,
  NEW_YEAR + 1_000,
  NEW_YEAR + 9 * MINUTE,
  NEW_YEAR + 10 * MINUTE,
  NEW_YEAR + 3 * HOUR,
  Date.UTC(2027, 0, 14, 15),
  Date.UTC(2027, 2, 3, 1),
];

describe('the months on paper', () => {
  // Catches: an old month that says other cents tomorrow or in March, two months that don't meet, a month that doesn't come to its end, and one
  // figure at the first hour of the 1st that isn't what they had then. (#18254: a month began with whatever record was still there.)
  it.each([
    ['whose exchange keeps midnight', true],
    ['whose record gets coarser with age', false],
  ])('says the same cents for good, for many people %s', (_who, midnights) => {
    for (let seed = 1; seed <= 25; seed++) {
      const one = somebody(seed, midnights);
      let kept = NOTHING_KEPT;
      const over = new Map<string, Statement>();
      for (const now of LOOKS) {
        const { statements, next, corrected } = one.read(now, kept);
        addUp(statements);
        expect(corrected).toBe('0');
        for (const month of statements) {
          const had = [month.from, month.to].map((at) => cents(one.worth(at)));
          if (month.start !== had[0] || month.end !== had[1]) expect([month.start, month.end], `${seed} ${month.name}`).toEqual(had);
          const begins = `${month.id}-01T00:00:00.000Z`;
          if (midnights && month.id !== '2026-10' && isoOnce(month.from) !== begins) expect(iso(month.from)).toBe(begins);
          if (month.running) continue;
          expect(over.get(month.id) ?? month).toEqual(month);
          over.set(month.id, month);
        }
        // the second device asks a moment later, with everything the first one told
        kept = keeping(kept, next);
        expect(one.read(now + 1_000, kept).statements.filter((month) => !month.running)).toEqual(
          statements.filter((month) => !month.running),
        );
      }
      expect([...over.keys()].sort()).toEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
      // somebody who looks in March for the first time reads what everybody else would, wherever midnight is known
      if (midnights)
        expect(one.read(LOOKS.at(-1)!, NOTHING_KEPT).statements.filter((month) => !month.running)).toEqual(
          [...over.values()].sort((a, b) => b.from - a.from),
        );
    }
  });

  // Catches: December that begins on 25 November from 31 December, 08:00 Bali, on, and a January without a beginning on the first morning.
  // Catches: the interest of this month told as a correction of the time before, in every month anew, and as money that lay there when the account began.
  it.each([
    ['whose exchange keeps midnight', true],
    ['whose record gets coarser with age', false],
  ])('tells what savings made in the month in which they made it, %s', (_who, midnights) => {
    const at = Date.UTC(2026, 10, 9, 5);
    const made = (t: number): Scaled => (t < at ? ZERO : amount(((t - at) / DAY) * 0.0921, 6));
    const came: Moved = { ...movedOf({ ...none, passed: [passed('in', 'USDC', '800', 1, '0x5a')] })[0]!, at };
    const saves: Saves = { at, put: d('800'), made, came: { ...came, legs: [{ where: 'savings', asset: 'USDC', amount: d('800') }] } };
    for (let seed = 1; seed <= 5; seed++) {
      const one = somebody(seed, midnights);
      let kept = NOTHING_KEPT;
      const over = new Map<string, Statement>();
      for (const now of LOOKS) {
        const { statements, next, corrected } = one.read(now, kept, { saves });
        addUp(statements);
        expect(corrected).toBe('0');
        for (const month of statements) {
          if (month.running) continue;
          expect(over.get(month.id) ?? month).toEqual(month);
          over.set(month.id, month);
        }
        kept = keeping(kept, next);
      }
      const byMonth = [...over.values()].sort((a, b) => a.from - b.from).map((month) => month.savings);
      const all = [0, 1, 2, 3, 4].map((i) => cents(sub(made(Date.UTC(2026, 10 + i)), made(Date.UTC(2026, 9 + i)))));
      expect(byMonth).toEqual(all.map((sum) => (sum === '0' ? undefined : sum)));
    }
  });

  it('turns from December to January at the first hour of the year, and keeps the beginning of December', () => {
    const one = somebody(7, true);
    const kept = keeping(NOTHING_KEPT, one.read(Date.UTC(2026, 11, 5), NOTHING_KEPT).next);
    const says = (now: number, stands = kept) =>
      one
        .read(now, stands)
        .statements.map((month) => [month.id, iso(month.from).slice(0, 16), month.running ? 'so far' : iso(month.to).slice(0, 16)]);
    const older = [
      ['2026-11', '2026-11-01T00:00', '2026-12-01T00:00'],
      ['2026-10', '2026-10-03T09:11', '2026-11-01T00:00'],
    ];
    const december = ['2026-12', '2026-12-01T00:00', 'so far'];
    for (const now of [COARSER, COARSER + MINUTE, NEW_YEAR - 1_000]) expect(says(now)).toEqual([december, ...older]);
    // until every list has brought what happened before midnight, December isn't over
    expect(says(NEW_YEAR + 9 * MINUTE)).toEqual([december, ...older]);
    expect(says(NEW_YEAR + 10 * MINUTE)).toEqual([
      ['2027-01', '2027-01-01T00:00', 'so far'],
      ['2026-12', '2026-12-01T00:00', '2027-01-01T00:00'],
      ...older,
    ]);
  });

  // Catches: "November" over the figures of 28 October to 30 November without a word about it.
  it('says from when a figure is, where nobody knows what was there at the first hour', () => {
    const one = somebody(3, false);
    const now = Date.UTC(2027, 1, 10);
    const [february, january, december] = one.read(now, NOTHING_KEPT).statements;
    expect(december!.note).toMatch(
      /^Your balance at the first hour of December and of January is unknown, so it begins with \d+ Nov, \d\d:\d\d UTC and ends with \d+ Dec, \d\d:\d\d UTC\.$/,
    );
    expect(february!.note).toMatch(/so it begins with 31 Jan, \d\d:\d\d UTC\.$/);
    expect(january!.to).toBe(february!.from);
  });

  // Catches: news of an old day that moves every old month without a word, or that is counted and told nowhere.
  it('tells what was found only later as a correction in the month that runs, once', () => {
    const one = somebody(11, true);
    const kept = keeping(NOTHING_KEPT, one.read(LOOKS[0]!, NOTHING_KEPT).next);
    const before = one.read(COARSER, kept).statements;
    const after = one.read(COARSER, kept, { found: d('0.17') });
    addUp(after.statements);
    expect(after.statements.slice(1)).toEqual(before.slice(1));
    expect(after).toMatchObject({ corrected: '0.17', statements: [{ id: '2026-12', corrected: '0.17', start: before[0]!.start }, {}, {}] });
    expect(after.statements[0]!.note).toMatch(/^The correction is for the time before 1 Dec, 00:00 UTC/);
    // it goes with December, and January knows nothing of it
    const closed = keeping(kept, one.read(NEW_YEAR + HOUR, kept, { found: d('0.17') }).next);
    const [january, december] = one.read(NEW_YEAR + DAY, closed, { found: d('0.17') }).statements;
    expect([january!.corrected, december!.corrected]).toEqual([undefined, '0.17']);
    expect(january!.start).toBe(december!.end);
  });

  // Catches: a market that moves told as a correction, month after month, for whoever holds coins that no list saw come (beta, 1 Jan 2027, #22266).
  it('keeps how many coins no list saw come and at what price they counted, and then tells their price with the coins', () => {
    const [opened, newYear, february] = [Date.UTC(2026, 11, 20), NEW_YEAR, Date.UTC(2027, 1, 1)];
    /** Dollars that never change, and coins that count at the price of now wherever nobody says another one. */
    const read = (now: number, mark: string, kept: KeptMonths, many = '3'): ReturnType<typeof monthsOf> => {
      const value = times(d(many), d(mark));
      const moments = [opened, newYear, february, now]
        .filter((t) => t <= now)
        .map((t) => ({ ...NOTHING, t, worth: add(d('1000'), value) }));
      const costs = (_asset: string, t: number) => (t === newYear ? d('41.5') : t === february ? d('44.25') : null);
      const unseen = [{ asset: 'HYPE', many: d(many), value }];
      const past = { moments: atTheirTime(moments, unseen, { price: costs, last: pinsOf(kept).last }), note: null, stopped: null };
      return monthsOf({ ...past, unlisted: unseen, costs: { coins: ['HYPE'], price: costs } }, kept);
    };
    const first = read(opened + DAY, '40', NOTHING_KEPT);
    addUp(first.statements);
    expect(first.next!.opening).toMatchObject({ value: '1120', unseen: [{ asset: 'HYPE', amount: '3', price: '40' }] });
    // The market moves between the two looks, and it is the same month all the same. More of them, or another sum beside them, is another one
    const again = (mark: string, many?: string) => isToldAgain(first.next!, read(opened + DAY, mark, NOTHING_KEPT, many).next!);
    expect([again('40'), again('44.123'), again('40', '4')]).toEqual([true, true, false]);
    const other = { ...first.next!, opening: { ...first.next!.opening, value: '1120.1' } };
    expect(isToldAgain(first.next!, other)).toBe(false);
    const kept = keeping(NOTHING_KEPT, first.next);
    // December ends at the price of its last moment, and January goes on from there, whatever the market does while it runs
    const december = read(newYear + HOUR, '42', kept);
    expect(december.next!.months).toMatchObject([{ coins: '4.5', end: '1124.5', unseen: [{ amount: '3', price: '41.5' }] }]);
    const closed = keeping(kept, december.next);
    for (const [mark, coins] of [
      ['42', '1.5'],
      ['39', '-7.5'],
      ['50', '25.5'],
    ] as const) {
      const now = read(newYear + 5 * DAY, mark, closed);
      addUp(now.statements);
      expect(now).toMatchObject({
        corrected: '0',
        statements: [
          { id: '2027-01', start: '1124.5', coins },
          { id: '2026-12', coins: '4.5' },
        ],
      });
      // One more of them can't have lain there before, or what is kept would have been more: it came this month, and its price made nobody anything.
      const more = read(newYear + 5 * DAY, mark, closed, '4');
      addUp(more.statements);
      expect(more).toMatchObject({
        corrected: '0',
        statements: [
          { id: '2027-01', start: '1124.5', in: mark, coins },
          { id: '2026-12', end: '1124.5', coins: '4.5' },
        ],
      });
      expect(more.statements[0]!.corrected).toBeUndefined();
      expect(more.statements[0]!.note).toBe('Came in includes funds with an unknown date, at their latest price.');
    }
    // A month kept before it wrote down how many there were: a hundred of them came since, and a few dollars are a difference in price.
    const old = { ...closed, months: closed.months.map((one) => ({ ...one, unseen: undefined })) };
    const hundred = read(newYear + 5 * DAY, '50', old, '103');
    addUp(hundred.statements);
    expect(hundred.corrected).toBe('0');
    expect(hundred.statements[0]!.start).toBe('1124.5');
    const near = { ...old, months: old.months.map((one) => ({ ...one, end: '1120' })) };
    expect(read(newYear + 5 * DAY, '50', near).corrected).toBe('4.5');
  });

  // Catches: the money of a place that is silent for a moment told as a correction, or kept in no month for good.
  it('says that it can’t tell what came since, instead of a correction, while a place is silent', () => {
    const one = somebody(5, true);
    const wallet = { found: d('250') };
    const kept = keeping(NOTHING_KEPT, one.read(LOOKS[0]!, NOTHING_KEPT, wallet).next);
    const why = 'Your wallet on Base couldn’t be read, so it isn’t counted here.';
    const { statements, next, corrected } = one.read(COARSER, kept, { silent: why });
    expect(statements.map((month) => [month.id, month.end])).toEqual([...kept.months].reverse().map((month) => [month.id, month.end]));
    expect(statements[0]!.note).toBe(`Activity since 1 Dec, 00:00 UTC is unknown right now. ${why}`);
    expect([next, corrected]).toEqual([null, '0']);
    expect(one.read(COARSER, kept, wallet).statements[0]).toMatchObject({ id: '2026-12', running: true, start: kept.months[1]!.end });
  });

  // Catches: the month that runs missing for good, because one fee that the wallet paid can't be read any more (31 Dec 2026, the beta).
  it('tells the month in which a network fee isn’t known, and names that fee', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const one = somebody(seed, true);
      const first = LOOKS[0]!;
      const kept = keeping(NOTHING_KEPT, one.read(first, NOTHING_KEPT, { fees: [] }).next);
      const fee = { at: Date.UTC(2026, 11, 14, 9), took: '0.01', told: false };
      const [now, ...older] = one.read(COARSER, kept, { fees: [fee] }).statements;
      addUp([now!, ...older]);
      expect([now!.running, now!.id, now!.start, now!.end]).toEqual([true, '2026-12', one.had(now!.from, [fee]), one.had(COARSER, [fee])]);
      expect(older.map((month) => month.id)).toEqual(['2026-11', '2026-10']);
      // told, the same fee stands in Fees, and nothing is left to correct
      const [known] = one.read(COARSER, kept, { fees: [{ ...fee, told: true }] }).statements;
      expect([known!.start, known!.end, known!.corrected, known!.note]).toEqual([now!.start, now!.end, undefined, undefined]);
      expect(Number(now!.fees)).toBeGreaterThan(Number(known!.fees));
      expect(now!.note).toBe(
        'Fees exclude one unknown network fee of 14 Dec. The correction includes it and everything else from before 1 Dec, 00:00 UTC that was found later.',
      );
      // over, it is kept like every other month, and January begins with what they really had
      const closed = keeping(kept, one.read(NEW_YEAR + HOUR, kept, { fees: [fee] }).next);
      expect(closed.months.map((month) => month.id)).toEqual(['2026-10', '2026-11', '2026-12']);
      const [january, december] = one.read(NEW_YEAR + DAY, closed, { fees: [fee] }).statements;
      expect([january!.start, january!.corrected, january!.note]).toEqual([one.had(NEW_YEAR, [fee]), undefined, undefined]);
      expect(december!.note).toMatch(/^Fees exclude one unknown network fee of 14 Dec/);
      // and it stays so when somebody can say the fee after all
      expect(one.read(NEW_YEAR + DAY, closed, { fees: [{ ...fee, told: true }] }).statements).toEqual([january, december, ...older]);
    }
  });

  // Catches: a month kept for good with a sum that is too low by the fee of a later month.
  it('gives no sum to a moment before the unknown fee that nobody kept', () => {
    const one = somebody(9, true);
    const october = keeping(NOTHING_KEPT, one.read(Date.UTC(2026, 10, 5), NOTHING_KEPT, { fees: [] }).next);
    const fees = [3, 14, 14, 20].map((day) => ({ at: Date.UTC(2026, 11, day, 9), took: '0.01', told: false }));
    const { statements, next } = one.read(COARSER, october, { fees });
    addUp(statements);
    expect(statements.map((month) => month.id)).toEqual(['2026-12', '2026-10']);
    expect(statements[0]).toMatchObject({ start: one.had(Date.UTC(2026, 10, 1), fees), end: one.had(COARSER, fees) });
    expect(statements[0]!.note).toMatch(/^Fees exclude 4 unknown network fees between 3 Dec and 20 Dec\. The correction includes them/);
    expect(statements[0]!.note).toContain('Your balance at the first hour of December is unknown, so it begins with 1 Nov, 00:00 UTC.');
    expect(next).toBeNull();
    // nothing is kept yet: it begins after the last of them, and says why
    const [fresh, ...more] = one.read(COARSER, NOTHING_KEPT, { fees }).statements;
    expect([more, fresh!.from > fees[3]!.at, fresh!.end]).toEqual([[], true, one.had(COARSER, fees)]);
    expect(fresh!.note).toMatch(/^The network fee is unknown\./);
  });

  /** One month from its first moment until now, with exactly this in it. */
  const oneMonth = (
    did: Partial<Record<'deposits' | 'withdrawals' | 'apart' | 'trading' | 'funding' | 'fees', string>>,
    { start, prices, coins = ['ETH'] }: { start: string; prices: string; coins?: readonly string[] },
  ) => {
    const [t, now] = [Date.UTC(2026, 11, 3), Date.UTC(2026, 11, 30)];
    const none = { deposits: ZERO, withdrawals: ZERO, apart: ZERO, crossed: ZERO, trading: ZERO, funding: ZERO, fees: ZERO };
    const parts = { ...none, ...Object.fromEntries(Object.entries(did).map(([line, amount]) => [line, d(amount)])) };
    const worth = sumOf([d(start), ...Object.values(parts), d(prices)]);
    const past = {
      moments: [
        { t, worth: d(start), ...parts },
        { t: now, worth, ...none },
      ],
      stopped: null,
      note: null,
      costs: { coins, price: () => d('1576') },
    };
    const read = (at: number, kept = NOTHING_KEPT) =>
      monthsOf(
        {
          ...past,
          moments: [
            past.moments[0]!,
            ...[Math.min(at, NEW_YEAR), at].filter((t, i, all) => t !== all[i - 1]).map((t) => ({ ...past.moments[1]!, t })),
          ],
        },
        kept,
      );
    return { read, now };
  };

  // Catches: $0.99 in fees where exactly $1.00 was paid, because the coins cost a part of a cent more by now (seen on a test machine, 30 Dec 2026).
  it('never bends what was paid or what came in: a change of price has a line of its own', () => {
    const did = { deposits: '1.572', withdrawals: '-21.7', fees: '-1' };
    const { read, now } = oneMonth(did, { start: '10000', prices: '0.0046' });
    const [december] = read(now).statements;
    expect(december).toMatchObject({ in: '1.57', out: '-21.7', fees: '-1', funding: '0', trading: '0', coins: '0.01', end: '9978.88' });
    expect(december!.rounding).toBeUndefined();
    addUp(read(now).statements);

    const roll = dice(5);
    for (let k = 0; k < 400; k++) {
      const any = (size: number) => ((roll() - 0.5) * size).toFixed(6);
      const paid = { deposits: any(9).replace('-', ''), withdrawals: any(9), apart: any(3), funding: any(2), fees: any(1) };
      const more = k % 2 ? { trading: any(20) } : {};
      const [one] = oneMonth({ ...paid, ...more }, { start: '500', prices: k % 3 ? any(4) : '0', coins: k % 3 ? ['ETH'] : [] }).read(
        now,
      ).statements;
      addUp([one!]);
      const { in: came, out, apart = '0', funding, fees } = one!;
      expect({ came, out, apart, funding, fees }).toEqual({
        came: cents(d(paid.deposits)),
        out: cents(d(paid.withdrawals)),
        apart: cents(d(paid.apart)),
        funding: cents(d(paid.funding)),
        fees: cents(d(paid.fees)),
      });
    }
  });

  // Catches: a cent that nobody can explain, or "Your coins" for somebody who never had one.
  it('calls the cent that rounding leaves over by its name where no price has a part in it, also in a month that is kept', () => {
    const { read, now } = oneMonth({ deposits: '10.004', fees: '-0.004', funding: '0.004' }, { start: '100.004', prices: '0', coins: [] });
    const [december] = read(now).statements;
    expect(december).toMatchObject({ in: '10', fees: '0', funding: '0', coins: '0', rounding: '0.01', end: '110.01' });
    addUp([december!]);
    const { statements, next } = read(Date.UTC(2027, 0, 1, 3));
    const over = statements.find((one) => one.id === '2026-12')!;
    expect(over).toMatchObject({ running: false, coins: '0', rounding: '0.01' });
    const kept = keeping(NOTHING_KEPT, next);
    expect(sumOf([kept.months[0]!.start, kept.months[0]!.in, kept.months[0]!.coins].map(d))).toBe(d(kept.months[0]!.end));
    expect(read(Date.UTC(2027, 0, 2), kept).statements.at(-1)).toEqual(over);
  });
});
