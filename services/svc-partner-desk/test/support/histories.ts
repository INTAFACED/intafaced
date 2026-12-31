import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { parseAmount, SCALE, type Amount } from '@intafaced/money-math';
import { VenueClock } from '../../src/venue/clock.js';
import { ROUNDINGS, judge, roundedShares, type Question, type Reading, type Verdict } from '../../src/domain/judge.js';

/** The same numbers for the same seed, on every machine. */
export function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export const DAY = 86_400_000;
export const LAG = 300_000;
const MINUTE = 60_000;
const CLOSE_AFTER = 60 * MINUTE;

export interface Told {
  readonly verdict: Verdict;
  readonly from: number;
  readonly to: number;
  readonly now: number;
  /** The answer that would be stored for this day. */
  readonly closed: boolean;
}
export interface Story {
  readonly verdicts: Told[];
  readonly trades: { happened: number; filled: number; owed: Amount; paid: Amount; seenAt: number; shares: Amount[] }[];
  readonly outside: { at: number; amount: Amount }[];
  readonly totalAt: (t: number) => Amount;
  /** When a reading really was asked and over, by the time that it carries. */
  readonly reallyAt: (at: number) => { begun: number; over: number };
  /** The first day of the desk. A trade that is stamped before it belongs to it all the same. */
  readonly firstDay: number;
  /** Some of the venue's servers lag behind or stand still. */
  readonly servers: boolean;
  /** Every trade that is never listed is one that the venue names, so the service knows that something is missing. */
  readonly allNamed: boolean;
  /** Every trade is paid and shown sooner or later, and nobody else pays the address. */
  readonly honest: boolean;
}

/** What happened, and what there is to ask about it. Nothing in it depends on an answer, so it is made up once and asked by every test. */
type Happened = Omit<Story, 'verdicts'> & { ask(twist: (q: Question) => Question): Told[] };
const known = new Map<number, Happened>();

/** A test can `twist` what the judge is asked, to see whether these histories would notice a fault. */
function story(seed: number, twist: (q: Question) => Question = (q) => q): Story {
  const happened = known.get(seed) ?? happenedIn(seed);
  // As many as the planted faults are asked about. A long run goes through many thousands, each of them once.
  if (known.size < 800) known.set(seed, happened);
  const { ask, ...rest } = happened;
  return { ...rest, verdicts: ask(twist) };
}

/**
 * Three days of one address: what really happened at the venue, and what a service that asks every few seconds saw of it, from lists
 * that show trades late and in the wrong order, and from totals that can be minutes old.
 */
function happenedIn(seed: number): Happened {
  const r = randomFrom(seed);
  const between = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const chance = (p: number) => r() < p;
  const rule = between(0, ROUNDINGS.length - 1);
  const trouble = {
    late: chance(0.4),
    never: chance(0.1),
    under: chance(0.35),
    outside: chance(0.35),
    /** Nobody makes up for what is not paid. */
    alone: chance(0.4),
    skew: chance(0.5),
    lost: chance(0.25),
    before: chance(0.05),
    /** Again and again exactly what fooled the service before: see `trap` below. */
    traps: chance(0.1),
    /** Some of the venue's servers lag behind or stand still, for up to almost five minutes. */
    servers: chance(0.4),
    /** Our service is started again now and then, and knows nothing of the venue's clock at first. */
    restarts: chance(0.4),
    /** All questions about the time go to the same server, and that one is behind. */
    pinned: chance(0.2),
    /** This computer's own clock is wrong, in either direction. */
    wall: chance(0.3),
    /** The desk begins in the first minute of a day, and trades at once. */
    dawn: chance(0.1),
    /** Many orders in the minute after a midnight. */
    midnights: chance(0.3),
    /** The venue says of its hidden orders that they traded. So the service knows of them, and only their trades are missing. */
    noted: chance(0.5),
    /** An order around a midnight is never listed, and one of the same size right after it is not paid. Nothing else is wrong. */
    hides: chance(0.08),
    /** Our service stands still from a trade that is not paid until the day is closed, and just then an order of the same size trades. */
    lags: chance(0.08),
  };
  if (trouble.lags) trouble.hides = false;
  if (trouble.hides || trouble.lags)
    Object.assign(trouble, { traps: false, under: false, outside: false, never: false, lost: false, before: false, noted: true });
  // Then nothing else is wrong that day, or it would never have ended as "matched".
  if (trouble.traps) Object.assign(trouble, { under: true, outside: false, never: false, lost: false, before: false });
  const honest =
    !trouble.hides && !trouble.lags && !trouble.under && !trouble.outside && !trouble.never && !trouble.lost && !trouble.before;
  const start = 1_800_000_000_000 - (1_800_000_000_000 % DAY) + (trouble.dawn ? between(0, 40_000) : between(0, DAY - 1));
  const firstMidnight = start - (start % DAY) + DAY;
  const end = start + 3 * DAY;
  const skewOf = () => (trouble.skew ? -between(0, 59_000) : between(-50, 50));

  const trades: {
    happened: number;
    filled: number;
    owed: Amount;
    paid: Amount;
    seenAt: number;
    shares: Amount[];
    order: number;
    /** When the venue's lists show it. */
    shownAt: number;
  }[] = [];
  const outside: { at: number; amount: Amount }[] = trouble.before ? [{ at: start - 1, amount: parseAmount('0.25') }] : [];
  const orders: { prepared: number; last: number; hidden: boolean; notedAt: number }[] = [];
  let follows: { at: number; soon: boolean } | null = null;
  let previous = 0n;
  for (let n = between(1, 25); n > 0; n -= 1) {
    // Often the next one comes right after it.
    const prepared: number = follows
      ? Math.min(follows.at + between(200, follows.soon ? 5_000 : 60_000), end - 1)
      : trouble.dawn && orders.length === 0
        ? start + between(1_000, 15_000)
        : trouble.midnights && chance(0.3)
          ? firstMidnight + between(0, 1) * DAY + between(-20_000, 40_000)
          : between(start + 1_000, end - 1);
    // An order that waits in the book, trades and is not paid. The lists hide that for up to a minute, while the next trade is
    // shown at once. As soon as it is shown, the same amount comes from elsewhere.
    const trap = trouble.traps && chance(0.4);
    const rests = trap || chance(0.3);
    // Many who trade often only close what they opened a moment ago, or do the same again.
    const same = follows !== null && previous > 0n && chance(0.4) ? previous : null;
    const pieces = trap || same ? 1 : between(1, 4);
    let whole = 0n;
    // Lost and never shown by any list. What it was paid is all there is to see of it.
    const hidden = !trap && trouble.lost && chance(0.2);
    // A member can take almost a minute to sign.
    const sent = prepared + (chance(0.5) ? between(0, 1_000) : between(0, 55_000));
    let at = sent + between(300, 4_000);
    for (let i = 0; i < pieces; i += 1) {
      if (i > 0 || rests) at += trap ? between(60_000, 600_000) : rests ? between(1_000, DAY / 2) : between(0, 2);
      const price = parseAmount(String(between(100, 60_000)));
      const size = same ?? parseAmount(`0.${String(between(1, 99_999)).padStart(5, '0')}`);
      const nominal = (price * size) / SCALE / 2_000n;
      const fee = nominal - (nominal % 10n ** 12n);
      const share = chance(0.5) ? 50_000 : between(1, 80_000);
      const amount = (fee * BigInt(share)) / 100_000n;
      if (amount === 0n) continue;
      whole += size;
      const shares = roundedShares({ price, size, feeTenthsBp: 50, fee, share, amount });
      const owed = shares[rule]!;
      const cut = trap ? 100n : trouble.under && !trouble.traps && chance(0.3) ? [1n, 10n, 50n, 100n][between(0, 3)]! : 0n;
      const never = trouble.never && chance(0.2);
      const slow = trouble.late && chance(0.3);
      const shownAt = trap
        ? at + between(5_000, 59_000)
        : hidden || never
          ? Number.POSITIVE_INFINITY
          : at + (slow ? between(0, chance(0.5) ? 90_000 : 30 * 60_000) : 0);
      trades.push({
        happened: at,
        filled: at + skewOf(),
        owed,
        paid: owed - (owed * cut) / 100n,
        seenAt: Number.POSITIVE_INFINITY,
        shares,
        order: orders.length,
        shownAt,
      });
      // Outside income that is just what was held back: long before, just before, between the parts, or after. The hardest case.
      if (trap) outside.push({ at: shownAt + between(200, 6_000), amount: owed });
      else if (cut > 0n && !trouble.alone && chance(0.6)) {
        // The last two: while the lists still hide it, and shortly after they show it.
        const shown = Number.isFinite(shownAt) ? shownAt : at;
        const when = [
          between(-DAY / 2, 0),
          between(-58_000, 0),
          between(0, 5_000),
          between(0, DAY),
          between(0, shown - at),
          shown - at + between(0, 120_000),
        ][between(0, 5)]!;
        outside.push({ at: Math.max(start, at + when), amount: (owed * cut) / 100n });
      }
    }
    previous = whole;
    orders.push({ prepared, last: at, hidden, notedAt: hidden && trouble.noted ? at + between(200, 6_000) : Number.POSITIVE_INFINITY });
    follows = trap || chance(0.45) ? { at, soon: trap } : null;
  }
  if (trouble.outside && !(trouble.under && trouble.alone))
    for (let n = between(1, 3); n > 0; n -= 1)
      outside.push({ at: between(start, end), amount: parseAmount(chance(0.5) ? '0.25' : `0.${between(1, 999)}`) });

  // An hour in which somebody trades all the while, and every total comes from the same server that is behind. Drawn by itself, so that
  // the other histories stay what they are.
  const busy = randomFrom(seed + 1_000_000);
  const within = (a: number, b: number) => a + Math.floor(busy() * (b - a + 1));
  const steady = busy() < 0.1 && !trouble.hides && !trouble.lags && !trouble.traps && orders.every((o) => !o.hidden);
  const behind = { from: start + within(5 * MINUTE, 2 * DAY), to: 0, by: 0 };
  if (steady) {
    trouble.servers = true;
    const every = within(20_000, 90_000);
    behind.by = within(500, LAG - 10_000);
    let at = behind.from;
    for (let n = within(15, 60); n > 0; n -= 1) {
      at += within(every / 2, every);
      const price = parseAmount(String(within(100, 60_000)));
      const size = parseAmount(`0.${String(within(1_000, 99_999)).padStart(5, '0')}`);
      const nominal = (price * size) / SCALE / 2_000n;
      const fee = nominal - (nominal % 10n ** 12n);
      const shares = roundedShares({ price, size, feeTenthsBp: 50, fee, share: 50_000, amount: (fee * 50_000n) / 100_000n });
      const owed = shares[rule]!;
      const cut = trouble.under && busy() < 0.05 ? [10n, 100n][within(0, 1)]! : 0n;
      trades.push({
        happened: at,
        filled: at + (trouble.skew ? -within(0, 59_000) : within(-50, 50)),
        owed,
        paid: owed - (owed * cut) / 100n,
        seenAt: Number.POSITIVE_INFINITY,
        shares,
        order: orders.length,
        shownAt: at,
      });
      orders.push({ prepared: at - within(300, 2_000), last: at, hidden: false, notedAt: Number.POSITIVE_INFINITY });
    }
    behind.to = at;
  }

  /** Between these two nothing is read. */
  let still: { from: number; to: number } | null = null;
  if (trouble.hides || trouble.lags) {
    const midnight = firstMidnight + between(0, 1) * DAY;
    // With `lags` the first one is the trade that is not paid, and the second one waits in the book until the closing reading is near.
    const lost = midnight + (trouble.lags ? between(-6 * 3_600_000, -MINUTE) : between(-9 * MINUTE, chance(0.3) ? 3 * MINUTE : 0));
    const closes = midnight + CLOSE_AFTER;
    if (trouble.lags) still = { from: Math.max(start + 1_000, lost - 5 * MINUTE), to: closes };
    const price = parseAmount(String(between(100, 60_000)));
    const size = parseAmount(`0.${String(between(1_000, 99_999)).padStart(5, '0')}`);
    const nominal = (price * size) / SCALE / 2_000n;
    const fee = nominal - (nominal % 10n ** 12n);
    const shares = roundedShares({ price, size, feeTenthsBp: 50, fee, share: 50_000, amount: (fee * 50_000n) / 100_000n });
    const owed = shares[rule]!;
    if (lost > start + 2_000)
      for (const [prepared, hidden] of [
        [lost, true],
        [Math.max(lost, midnight) + between(5_000, 9 * MINUTE), false],
      ] as const) {
        const late = trouble.lags && !hidden;
        const happened = late ? closes + between(-60_000, 9_000) : prepared + between(300, 2_000);
        trades.push({
          happened,
          filled: happened + skewOf(),
          owed,
          paid: hidden !== trouble.lags ? owed : 0n,
          seenAt: Number.POSITIVE_INFINITY,
          shares,
          order: orders.length,
          shownAt: trouble.lags ? happened + (late ? between(60_000, LAG - 10_000) : 0) : hidden ? Number.POSITIVE_INFINITY : happened,
        });
        const notedAt = hidden && !trouble.lags ? happened + between(200, 6_000) : Number.POSITIVE_INFINITY;
        orders.push({ prepared, last: happened, hidden: hidden && !trouble.lags, notedAt });
      }
  }

  const totalAt = (t: number): Amount =>
    trades.filter((x) => x.happened <= t).reduce((s, x) => s + x.paid, 0n) +
    outside.filter((x) => x.at <= t).reduce((s, x) => s + x.amount, 0n);
  const lagNow = () => (trouble.servers && chance(0.3) ? between(500, LAG - 10_000) : 0);
  // The lists are asked every few seconds while an order waits. From a server that lags they are older ones.
  for (const t of trades) if (Number.isFinite(t.shownAt)) t.seenAt = t.shownAt + lagNow() + between(200, 6_000);
  const seenLast = orders.map((_, n) => Math.max(0, ...trades.filter((t) => t.order === n).map((t) => t.seenAt)));

  // The total is read as in `recipientsToRead`: every ten minutes while there is a reason to, every minute while money is missing, and
  // after the end of each day. Now and then somebody opens the page.
  const readings: Reading[] = [];
  const real = new Map<number, { begun: number; over: number }>();
  const pinnedTo = between(1_000, LAG - 10_000);
  // Both clocks behind at once is more than we allow for: then nobody can know.
  const wallOff = trouble.wall ? between(trouble.pinned ? 0 : -600_000, 600_000) : 0;
  let clock = new VenueClock(LAG);
  /** What the venue said about its time since the last reading, with the moments when we heard it. */
  let said: { venue: number; heard: number }[] = [];
  /** One question about the time, asked at `t`. */
  const askTime = (t: number) => said.push({ venue: t - (trouble.pinned ? pinnedTo : lagNow()), heard: t });
  /**
   * Tells the clock what was said. It is asked only at a reading, and by then it has forgotten every answer that is six minutes older
   * than a later one. So those are left out: that is most of three days.
   */
  const tellClock = () => {
    let latest = Number.NEGATIVE_INFINITY;
    const remembered = said.reverse().filter(({ heard }) => {
      latest = Math.max(latest, heard);
      return heard > latest - 6 * MINUTE;
    });
    for (const { venue, heard } of remembered.reverse()) clock.note(venue, heard);
    said = [];
  };
  const read = (t: number) => {
    const over = t + between(0, 900);
    askTime(t);
    tellClock();
    const started = clock.least(t)!;
    let at = clock.most(started + over - t, over + wallOff);
    while (real.has(at)) at += 1;
    real.set(at, { begun: t, over });
    readings.push({
      started,
      at,
      begunNo: t,
      endedNo: over,
      total: totalAt(between(t, over) - (t >= behind.from && t <= behind.to ? behind.by : lagNow())),
    });
  };
  read(start);
  const moments = Array.from({ length: between(0, 40) }, () => between(start, end));
  // Somebody also happens to look shortly before a trade.
  for (const t of trades) if (chance(0.3)) moments.push(Math.max(start, t.happened - between(1, 55_000)));
  for (let midnight = firstMidnight; midnight < end + DAY; midnight += DAY)
    // Every attempt to close reads the total again, ten minutes apart at most: see `finishClosing`.
    for (let n = 0; n < 13; n += 1) moments.push(midnight + CLOSE_AFTER + n * 10 * MINUTE + between(0, 9_000));
  moments.sort((a, b) => a - b);
  const shown = trades.filter((t) => Number.isFinite(t.seenAt)).sort((a, b) => a.seenAt - b.seenAt);
  let owed = 0n;
  let count = 0;
  let newest = 0;
  for (let t = start; t < end + 2 * 3_600_000; t += MINUTE + between(0, 5_000)) {
    if (trouble.restarts && chance(0.002)) {
      clock = new VenueClock(LAG, readings.at(-1)!.started);
      said = [];
    }
    for (const later of [0, 15_000, 30_000, 45_000]) askTime(t - MINUTE + later);
    while (moments.length > 0 && moments[0]! <= t) read(moments.shift()!);
    for (; count < shown.length && shown[count]!.seenAt <= t; count += 1) {
      owed += shown[count]!.owed;
      newest = Math.max(newest, shown[count]!.filled);
    }
    const last = readings.at(-1)!;
    const short = last.total < owed && newest > t - 6 * LAG;
    if (real.get(last.at)!.over > t - (short ? MINUTE : 10 * MINUTE)) continue;
    const waits = orders.some((o, n) => o.prepared <= t && (o.last > t || (!o.hidden && seenLast[n]! > t)));
    if (short || waits || (count > 0 && shown[count - 1]!.seenAt > last.begunNo!)) read(t);
  }
  readings.sort((a, b) => a.begunNo! - b.begunNo!);
  if (still) readings.splice(0, readings.length, ...readings.filter((x) => x.begunNo! < still.from || x.begunNo! >= still.to));

  const askedAt = (twist: (q: Question) => Question, now: number, from: number, to: number, closed: boolean): Told => {
    const since = orders
      .filter((o, n) => {
        if (o.prepared > now) return false;
        // As in `verdictOn`: after a day it only holds up the time in which its trades were.
        if (Number.isFinite(o.notedAt)) return !(now >= o.notedAt + DAY && (o.notedAt < from || o.prepared >= to));
        // Its answer was lost, and it is searched for until it is certain that it is gone.
        if (o.hidden) return now <= o.prepared + 700_000;
        // The status says that more of it traded than is listed. One from a server that lags says so a little later.
        return trades.some((t) => t.order === n && t.happened <= now - (trouble.servers ? LAG : 0) && t.seenAt > now);
      })
      .map((o) => o.prepared);
    const verdict = judge(
      twist({
        readings: readings.filter((x) => x.endedNo! <= now),
        trades: trades
          .filter((t) => t.seenAt <= now)
          .map((t) => ({
            id: String(trades.indexOf(t)),
            filled: t.filled,
            seenNo: t.seenAt,
            sent: orders[t.order]!.prepared,
            sentNo: orders[t.order]!.prepared,
            shares: t.shares,
            here: true,
          })),
        from,
        to,
        now,
        closesAt: to + CLOSE_AFTER,
        confirmMs: 2 * LAG,
        // As in `completeUpTo`: orders that wait in the book hold it back by as much as an answer can be old, the others from their start.
        knownUpTo: Math.min(now - LAG, ...since.map((prepared) => prepared - 1)),
        underWay: since.length > 0 ? Math.min(...since) : null,
        neverListed: orders.filter((o) => now >= o.notedAt + DAY).map((o) => ({ from: o.prepared, to: o.notedAt })),
      }),
    );
    return { verdict, from, to, now, closed };
  };
  // When somebody asks, about which days. Drawn here, so that the same moments are asked about whatever the answers are.
  const first = firstMidnight - DAY;
  const days: { from: number; looks: number[]; closing: number }[] = [];
  for (let day = first; day + DAY < end; day += DAY) {
    // Somebody looks at the day between its end and its closing.
    const looks = [day + DAY + between(0, CLOSE_AFTER), day + DAY + between(0, CLOSE_AFTER)];
    days.push({ from: day, looks, closing: day + DAY + CLOSE_AFTER + between(1_000, 60_000) });
  }
  const soFar = [...Array.from({ length: 6 }, () => between(start + 1, end)), end + 7_200_000];
  const ask = (twist: (q: Question) => Question): Told[] => {
    const verdicts: Told[] = [];
    for (const { from, looks, closing } of days) {
      for (const now of looks) verdicts.push(askedAt(twist, now, from, from + DAY, false));
      // Asked again and again until the answer is final. That one is stored.
      let told = askedAt(twist, closing, from, from + DAY, true);
      for (let n = 0; n < 24 && !told.verdict.final; n += 1) told = askedAt(twist, told.now + 5 * MINUTE, from, from + DAY, true);
      verdicts.push(told);
    }
    for (const now of soFar) verdicts.push(askedAt(twist, now, first, now + 1, false));
    return verdicts;
  };
  return {
    ask,
    trades,
    outside,
    totalAt,
    reallyAt: (at) => real.get(at) ?? real.get(readings.find((x) => x.started + 900 === at)!.at)!,
    firstDay: first,
    servers: trouble.servers,
    allNamed: trades.every((t) => Number.isFinite(t.shownAt) || Number.isFinite(orders[t.order]!.notedAt)),
    honest,
  };
}

export const total = (list: readonly Amount[]): Amount => list.reduce((s, x) => s + x, 0n);

type Twists = Record<string, (q: Question) => Question>;
/** Faults that these histories have to notice: what a judge that had them would be asked. These are about times, */
export const ABOUT_TIMES = {
  'an old total is believed at once': (q) => ({ ...q, confirmMs: 0 }),
  'the time of a reading is what a server that is behind says': (q) => ({
    ...q,
    readings: q.readings.map((r) => ({ ...r, at: r.started + 900, endedNo: null })),
    trades: q.trades.map((t) => ({ ...t, sentNo: null })),
  }),
  'a period is closed at midnight': (q) => ({ ...q, closesAt: q.to, trades: q.trades.filter((t) => t.seenNo! < q.to) }),
} satisfies Twists;
/** and these about trades that are not listed. */
export const ABOUT_TRADES = {
  'a trade that is not listed yet counts as later than the reading': (q) => ({
    ...q,
    trades: q.trades.map((t) => ({ ...t, sentNo: Number.POSITIVE_INFINITY })),
  }),
  'a day is final although trades from before its reading are not known yet': (q) => ({ ...q, knownUpTo: Number.POSITIVE_INFINITY }),
  'orders that are never listed are nobody’s business': (q) => ({ ...q, neverListed: [] }),
} satisfies Twists;
const PLANTED = { ...ABOUT_TIMES, ...ABOUT_TRADES };
type Fault = keyof typeof PLANTED;

/** Holds every answer about these histories against the venue's own books. */
function examineHere(first: number, stories: number, twist?: (q: Question) => Question) {
  const count = {
    stories: 0,
    /** "Matched" or "adds up so far". */
    fits: 0,
    /** There was a trade without its money, and nobody else paid the address: how often it was reported, with its time and amount. */
    uncovered: 0,
    /** The sum is right, and still a trade was not paid: others paid exactly as much. How often that stood next to "others have paid". */
    covered: 0,
    coveredAndOthersNamed: 0,
    ordinaryDays: 0,
    ordinaryNotMatched: 0,
    laggingDays: 0,
    laggingNotMatched: 0,
    notChecked: 0,
  };
  const why = new Map<string, number>();
  const wrong: string[] = [];
  for (let seed = first; seed < first + stories; seed += 1) {
    const s = story(seed, twist);
    count.stories += 1;
    for (const { verdict: v, from, to, now, closed } of s.verdicts) {
      const known = s.trades.filter((t) => t.seenAt <= now);
      // On the first day of a desk also what is stamped before it: there is no other day for it.
      const day = known.filter((t) => (t.filled >= from || from === s.firstDay) && t.filled < to);
      const fail = (what: string) => wrong.push(`seed ${seed}, ${closed ? 'closed' : 'open'} ${v.result}: ${what}`);
      if (s.honest && closed) {
        const kind = s.servers ? 'lagging' : 'ordinary';
        count[`${kind}Days`] += 1;
        if (v.result !== 'matched') {
          count[`${kind}NotMatched`] += 1;
          const words = `${kind} ${v.result}: ${v.reason.replace(/[\d.]+ USDC/g, 'x').slice(0, 110)}`;
          why.set(words, (why.get(words) ?? 0) + 1);
        }
      }
      if (v.result === 'not_checkable') count.notChecked += 1;
      if (s.honest && v.result === 'mismatch') fail(`an honest desk is told ${v.reason}`);
      if (v.contradicted !== null) fail(`it would have said ${v.contradicted} beside a difference of ${v.difference}`);
      if (v.result === 'matched' || v.result === 'adds_up') {
        count.fits += 1;
        // The numbers next to it say the same, but for the rounding.
        const shown = v.difference! < 0n ? -v.difference! : v.difference!;
        if (shown > BigInt(known.length) * parseAmount('0.000001')) fail(`it shows a difference of ${v.difference}`);
        // What the venue really credited beyond the known trades, at any moment that an answer read then could be about.
        const beyond = (read: number): Set<Amount> => {
          const { begun, over: at } = s.reallyAt(read);
          const oldest = begun - (s.servers ? LAG : 0);
          const events = [...known.map((t) => t.happened), ...s.trades.map((t) => t.happened), ...s.outside.map((o) => o.at)];
          return new Set(
            [oldest, at, ...events.filter((t) => t > oldest && t <= at)].map(
              (t) => s.totalAt(t) - total(known.filter((x) => x.happened <= t).map((x) => x.owed)),
            ),
          );
        };
        const [begin, end] = [beyond(v.from!), beyond(v.to!)];
        if (![...begin].some((x) => end.has(x))) fail('the sums do not agree');
        if (day.some((t) => t.happened <= v.to! && t.paid !== t.owed)) {
          count.covered += 1;
          if (v.othersPaid) count.coveredAndOthersNamed += 1;
          // This is the promise: each trade is proven as long as nobody else pays this address.
          // "So far" is said a little earlier: for as long as an answer can be old, the money of a trade that is not listed yet can hide it.
          const unlisted = s.trades.some((t) => t.happened <= v.to! && t.happened > now - LAG && t.seenAt > now);
          // Only if the same history closes the day of each such trade with the difference that names it.
          const saidLater = day
            .filter((t) => t.happened <= v.to! && t.paid !== t.owed)
            .every((t) =>
              s.verdicts.some(
                (w) =>
                  w.closed &&
                  w.verdict.result === 'mismatch' &&
                  w.verdict.changes.some((c) => c.kind === 'less' && c.trades.some((x) => x.shares === t.shares)),
              ),
            );
          if (s.outside.length === 0 && s.allNamed && !(v.result === 'adds_up' && unlisted && saidLater))
            fail('nobody else ever paid this address, and still a trade was not paid');
        }
      }
      // Nobody else ever paid, and every trade that was paid is known: then nothing can cover a missing payment.
      if (!closed || s.outside.length > 0 || s.trades.some((t) => t.seenAt > now && t.happened <= now && t.paid > 0n)) continue;
      const short = day.filter((t) => t.paid !== t.owed);
      if (short.length === 0) continue;
      count.uncovered += 1;
      if (v.result !== 'mismatch') {
        fail(`${short.length} trade(s) were not paid in full`);
        continue;
      }
      const less = v.changes.filter((c) => c.kind === 'less');
      for (const t of short)
        if (!less.some((c) => c.after <= t.happened && t.happened <= c.by && c.trades.some((x) => x.shares === t.shares)))
          fail(`a trade at ${new Date(t.happened).toISOString()} was not paid, and no difference names it`);
      const named = new Set(less.flatMap((c) => c.trades.map((t) => t.shares)));
      const dust = BigInt(named.size) * parseAmount('0.000001');
      const missing = total(known.filter((t) => named.has(t.shares)).map((t) => t.owed - t.paid));
      // Which way of rounding the venue uses can be unknown until more trades came. That is less than a millionth for each trade.
      const off = total(less.map((c) => c.amount)) - missing;
      if (off > dust || off < -dust || less.length !== v.changes.length) fail(`${missing} is missing, and it says ${v.reason}`);
    }
  }
  return { count, why, wrong };
}

type Examined = ReturnType<typeof examineHere>;
interface Asked {
  readonly seeds: number[];
  readonly fault?: Fault | undefined;
}

/** What this file does when `start` runs it in a thread of its own. */
const THREAD = 'examines histories';
if (workerData === THREAD) {
  parentPort!.on('message', ({ seeds, fault }: Asked) =>
    parentPort!.postMessage(seeds.map((seed) => examineHere(seed, 1, fault && PLANTED[fault]))),
  );
  parentPort!.postMessage('ready');
}

/**
 * One thread for each processor, each with this file and the judge itself as one file of plain JavaScript. Vitest puts a getter on
 * everything a module imports, and the judge asks for `sure` so often here that more than half of the time went into that.
 */
async function start(): Promise<Worker[]> {
  const { build } = await import('esbuild');
  const service = fileURLToPath(new URL('../../', import.meta.url));
  // In here Node finds the packages of this service.
  const dir = await mkdtemp(join(service, 'node_modules/.histories-'));
  try {
    const outfile = join(dir, 'histories.mjs');
    await build({
      entryPoints: [join(service, 'test/support/histories.ts')],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: `node${process.versions.node}`,
      packages: 'external',
      logLevel: 'error',
    });
    return await Promise.all(
      Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
        const thread = new Worker(pathToFileURL(outfile), { workerData: THREAD, execArgv: [] });
        await once(thread, 'message');
        return thread;
      }),
    );
  } finally {
    await rm(dir, { recursive: true });
  }
}
let threads: Promise<Worker[]> | undefined;

/** Each thread always gets the same seeds, so it makes up each history once. The answers are put together in the order of the seeds. */
export async function examine(first: number, stories: number, fault?: Fault): Promise<Examined> {
  const all = await (threads ??= start());
  const parts = await Promise.all(
    all.map(async (thread, n) => {
      const seeds = Array.from({ length: stories }, (_, i) => first + i).filter((seed) => seed % all.length === n);
      // An error in the thread comes out here.
      const answer = once(thread, 'message');
      thread.postMessage({ seeds, fault } satisfies Asked);
      const [examined] = (await answer) as [Examined[]];
      if (examined.length !== seeds.length) throw new Error(`${seeds.length} histories were asked about, and ${examined.length} answered`);
      return examined.map((e, i) => ({ seed: seeds[i]!, ...e }));
    }),
  );
  const sum = examineHere(first, 0);
  for (const { count, why, wrong } of parts.flat().sort((a, b) => a.seed - b.seed)) {
    for (const key of Object.keys(count) as (keyof typeof count)[]) sum.count[key] += count[key];
    for (const [words, times] of why) sum.why.set(words, (sum.why.get(words) ?? 0) + times);
    sum.wrong.push(...wrong);
  }
  return sum;
}

export async function stopExamining(): Promise<void> {
  await Promise.all(((await threads) ?? []).map((thread) => thread.terminate()));
  threads = undefined;
}
