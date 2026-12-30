import { describe, expect, it } from 'vitest';
import type { KeptMonths } from '@intafaced/contracts/trade-kept-months-procedures';
import { add, dec, roundScaled, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Statement } from '../../plug/money';
import { d, fill, iso, none } from './month.testkit';
import { movedOf, type Lists } from './moved';
import { monthsOf, pinnedIn, pinsOf } from './months';
import { driftOf, madeOf, pastOf } from './past';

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
    if (!known.has(key)) known.set(key, of(key));
    return known.get(key)!;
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
  const until = (at: number) => booked.filter((one) => one.at <= at);
  const total = (rows: readonly Booked[], of: 'dollars' | 'coins' | 'made' | 'size') => sumOf(rows.map((one) => one[of]));
  const made = once((at: number) => add(total(until(at), 'made'), times(total(until(at), 'size'), future(at))));
  const dollars = once((at: number) => add(total(until(at), 'dollars'), made(at)));
  const coins = once((at: number) => total(until(at), 'coins'));
  const worth = once((at: number) => add(dollars(at), times(coins(at), coin(at))));
  const point = once((at: number) => ({ at: isoOnce(at), value: str(made(at)) }));
  const movedUntil = once((now: number) => {
    const fills = lists.fills.filter((one) => Date.parse(one.filledAt) <= now);
    return movedOf({ ...lists, fills, arrivals: lists.arrivals.filter((one) => Date.parse(one.arrivedAt) <= now) });
  });
  return { coin: once(coin), dollars, coins, worth, point, movedUntil };
});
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
  /** As the page counts it. `found`: money that lay there from the first day, and that no list tells the coming of. `silent`: a place didn't answer. */
  const read = (now: number, kept: KeptMonths, more: { readonly found?: Scaled; readonly silent?: string } = {}) => {
    const moved = movedUntil(now);
    const line = record(now);
    const end = dec(line.at(-1)!.value)!;
    const has = [
      { where: 'trading' as const, asset: 'USDC', amount: dollars(now) },
      { where: 'trading' as const, asset: 'HYPE', amount: coins(now) },
      ...(more.found ? [{ where: 'wallet' as const, asset: 'USDC', amount: more.found }] : []),
    ];
    const pins = pinsOf(kept);
    const price = (asset: string, at: number) => pins.price(asset, at) ?? (asset === 'HYPE' ? coin(at) : null);
    const past = pastOf({
      now,
      has,
      worth: add(worth(now), more.found ?? ZERO),
      made: pinnedIn(madeOf([line]), pins, end),
      moved,
      drift: driftOf(dollars(now), { at: -Infinity, worth: ZERO, made: end }, moved, ZERO),
      known: [],
      price,
      end,
    });
    if ('why' in past) throw new Error(past.why);
    const left = more.silent ? { partial: true as const, note: more.silent } : {};
    return monthsOf({ ...past, ...left, costs: { coins: ['HYPE'], price } }, kept);
  };
  return { read, worth };
}

/** Our service: it only adds, and only what goes on from what stands. */
function keeping(kept: KeptMonths, next: ReturnType<typeof monthsOf>['next']): KeptMonths {
  if (!next) return kept;
  const months = [...kept.months];
  for (const one of next.months) if (one.id > (months.at(-1)?.id ?? '')) months.push(one);
  return { opening: kept.opening ?? next.opening, months };
}
const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'funding', 'fees', 'corrected'] as const;
const IN_CENTS = /^-?\d+(\.\d{1,2})?$/;
/** Every line of every statement is looked at. `expect` is only asked for one that doesn't hold, because asking takes longer than the sum itself. */
function addUp(all: readonly Statement[]) {
  for (const one of all) {
    const end = str(sumOf([one.start, ...LINES.map((line) => one[line] ?? '0')].map(d)));
    if (end !== one.end) expect(end, one.name).toBe(one.end);
    for (const line of ['start', 'end', ...LINES] as const)
      if (!IN_CENTS.test(one[line] ?? '0')) expect(one[line] ?? '0').toMatch(IN_CENTS);
  }
  for (let k = 1; k < all.length; k++) expect([all[k]!.end, all[k]!.to]).toEqual([all[k - 1]!.start, all[k - 1]!.from]);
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
          expect([month.start, month.end], `${seed} ${month.name}`).toEqual([month.from, month.to].map((at) => cents(one.worth(at))));
          if (midnights && month.id !== '2026-10') expect(iso(month.from)).toBe(`${month.id}-01T00:00:00.000Z`);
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
      /^What you had at the first hour of December and of January isn’t known, so it begins with \d+ Nov, \d\d:\d\d UTC and ends with \d+ Dec, \d\d:\d\d UTC\.$/,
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
    expect(after.statements[0]!.note).toMatch(/^The correction is of the time before 1 Dec, 00:00 UTC/);
    // it goes with December, and January knows nothing of it
    const closed = keeping(kept, one.read(NEW_YEAR + HOUR, kept, { found: d('0.17') }).next);
    const [january, december] = one.read(NEW_YEAR + DAY, closed, { found: d('0.17') }).statements;
    expect([january!.corrected, december!.corrected]).toEqual([undefined, '0.17']);
    expect(january!.start).toBe(december!.end);
  });

  // Catches: the money of a place that is silent for a moment told as a correction, or kept in no month for good.
  it('says that it can’t tell what came since, instead of a correction, while a place is silent', () => {
    const one = somebody(5, true);
    const wallet = { found: d('250') };
    const kept = keeping(NOTHING_KEPT, one.read(LOOKS[0]!, NOTHING_KEPT, wallet).next);
    const why = 'Your wallet on Base couldn’t be read, so it isn’t counted here.';
    const { statements, next, corrected } = one.read(COARSER, kept, { silent: why });
    expect(statements.map((month) => [month.id, month.end])).toEqual([...kept.months].reverse().map((month) => [month.id, month.end]));
    expect(statements[0]!.note).toBe(`What happened since 1 Dec, 00:00 UTC can’t be told right now. ${why}`);
    expect([next, corrected]).toEqual([null, '0']);
    expect(one.read(COARSER, kept, wallet).statements[0]).toMatchObject({ id: '2026-12', running: true, start: kept.months[1]!.end });
  });
});

// --- measuring only, never for main
import { Session } from 'node:inspector';
import { afterAll as afterAllM, beforeAll as beforeAllM } from 'vitest';
const sessionM = new Session();
interface ModuleM { id: string; evaluated: boolean; meta?: { externalize?: string } }
const spansM: { name: string; from: number; to: number; mods: number }[] = [];
const modsM = () => [...(globalThis as unknown as { __vitest_worker__: { evaluatedModules: { idToModuleMap: Map<string, ModuleM> } } }).__vitest_worker__.evaluatedModules.idToModuleMap.values()].filter((m) => m.evaluated && !m.meta?.externalize);
import { afterEach as afterEachM, beforeEach as beforeEachM } from 'vitest';
let fromM = 0;
let startM = 0;
beforeEachM(() => void (fromM = performance.now()));
afterEachM(({ task }) => void spansM.push({ name: task.name, from: fromM - startM, to: performance.now() - startM, mods: modsM().length }));
interface FrameM { functionName: string; url: string; lineNumber: number }
interface NodeM { id: number; callFrame: FrameM; children?: number[] }
interface ProfileM { nodes: NodeM[]; samples: number[]; timeDeltas: number[] }
const postM = (m: string, p?: object) =>
  new Promise<unknown>((ok, no) => sessionM.post(m as never, p as never, ((e: Error | null, r: unknown) => (e ? no(e) : ok(r))) as never));
beforeAllM(async () => {
  sessionM.connect();
  await postM('Profiler.enable');
  await postM('Profiler.setSamplingInterval', { interval: 500 });
  await postM('Profiler.start');
  startM = performance.now();
});
afterAllM(async () => {
  const { profile: p } = (await postM('Profiler.stop')) as { profile: ProfileM };
  const by = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  let total = 0;
  for (const t of p.timeDeltas) total += t / 1000;
  const [self, incl] = [new Map<string, number>(), new Map<string, number>()];
  const plus = (m: Map<string, number>, k: string, t: number) => m.set(k, (m.get(k) ?? 0) + t);
  const name = (c: FrameM) => `${c.functionName || '(anon)'} ${c.url.split('/').slice(-2).join('/')}:${c.lineNumber + 1}`;
  p.samples.forEach((s, i) => {
    const t = p.timeDeltas[i]! / 1000;
    plus(self, name(by.get(s)!.callFrame), t);
    const seen = new Set<string>();
    for (let x: number | undefined = s; x; x = parent.get(x)) {
      const q = name(by.get(x)!.callFrame);
      if (!seen.has(q)) {
        seen.add(q);
        plus(incl, q, t);
      }
    }
  });
  // idle in each test
  let clock = 0;
  const idle = spansM.map(() => 0);
  let between = 0;
  p.samples.forEach((s: number, i: number) => {
    clock += p.timeDeltas[i] / 1000;
    if (by.get(s)!.callFrame.functionName !== '(idle)') return;
    const at = spansM.findIndex((one) => clock >= one.from && clock <= one.to);
    if (at < 0) between += p.timeDeltas[i] / 1000;
    else idle[at]! += p.timeDeltas[i] / 1000;
  });
  // what loading each file costs: everything below its own outermost function, without what it calls in other files' outermost ones
  const load = new Map<string, number>();
  p.samples.forEach((s: number, i: number) => {
    for (let x: number | undefined = s; x; x = parent.get(x)) {
      const c = by.get(x)!.callFrame;
      const up = by.get(parent.get(x) ?? -1)?.callFrame.functionName;
      if (up === '_runInlinedModule' && c.url.includes('/src/')) return plus(load, c.url.split('/').slice(-4).join('/'), p.timeDeltas[i] / 1000);
    }
  });
  const rows = spansM.map((one, i) => [one.to - one.from, idle[i], one.name] as const);
  const out = [`total ${total.toFixed(0)}`, ...[...rows].sort((a, b) => b[0] - a[0]).slice(0, 9).map((r) => `${r[0].toFixed(0).padStart(6)} idle ${r[1]!.toFixed(0)} ${r[2].slice(0, 90)}`)];
  const top = (what: string, m: Map<string, number>, n: number) => out.push(what, ...[...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(6)} ${k}`));
  top('self', self, 30);
  top('inclusive', incl, 45);
  console.log(out.map((one) => 'PROF ' + one).join('\n'));
});
