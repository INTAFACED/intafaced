import { parseAmount, type Amount } from '@intafaced/money-math';
import { describe, expect, it } from 'vitest';
import { LAG, story, type Told } from '../../test/support/histories.js';
import {
  CONDITION,
  CONDITION_EXCEPT,
  MATCHED,
  MATCHED_SO_FAR,
  ROUNDINGS,
  judge,
  type Question,
  type Reading,
  type Trade,
} from './judge.js';

const STORIES = Number(process.env.JUDGE_STORIES ?? 2_000);
const FIRST = Number(process.env.JUDGE_FIRST ?? 1);
const total = (list: readonly Amount[]): Amount => list.reduce((s, x) => s + x, 0n);

/** Holds every answer about these histories against the venue's own books. */
function examine(first: number, stories: number, twist?: (q: Question) => Question) {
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

describe('the judge', () => {
  it(`never calls a wrong sum "matched", and reports every shortfall that nobody covered, over ${STORIES} random histories`, () => {
    const { count, why, wrong } = examine(FIRST, STORIES);
    process.stdout.write(
      `JUDGE ${JSON.stringify({ first: FIRST, ...count, wrong: wrong.length })} ${JSON.stringify([...why].sort((a, b) => b[1] - a[1]).slice(0, 6), null, 1)}\n`,
    );
    expect(wrong.slice(0, 10)).toEqual([]);
    expect(count.uncovered).toBeGreaterThan(0);
    // An ordinary busy day still ends as "matched".
    expect(count.ordinaryNotMatched / count.ordinaryDays).toBeLessThan(0.01);
  }, 1_500_000);

  // Catches: too much is called missing when two payments are, and a payment "from somebody else" is made up later to make up for it; the
  // ordinary run doesn't reach these days, and simpler ones don't show it.
  it.each([2286, 2394, 6395, 7298])(
    'drawn day %i: two payments are missing while every total is old, and no more than that is said',
    (seed) => {
      expect(examine(seed, 1).wrong).toEqual([]);
    },
  );

  // If these histories were too kind to notice a fault that was really there, 0 wrong ones above would say little.
  it.each<[string, (q: Question) => Question]>([
    ['an old total is believed at once', (q) => ({ ...q, confirmMs: 0 })],
    [
      'a trade that is not listed yet counts as later than the reading',
      (q) => ({ ...q, trades: q.trades.map((t) => ({ ...t, sentNo: Number.POSITIVE_INFINITY })) }),
    ],
    [
      'the time of a reading is what a server that is behind says',
      (q) => ({
        ...q,
        readings: q.readings.map((r) => ({ ...r, at: r.started + 900, endedNo: null })),
        trades: q.trades.map((t) => ({ ...t, sentNo: null })),
      }),
    ],
    ['a day is final although trades from before its reading are not known yet', (q) => ({ ...q, knownUpTo: Number.POSITIVE_INFINITY })],
    ['orders that are never listed are nobody’s business', (q) => ({ ...q, neverListed: [] })],
    ['a period is closed at midnight', (q) => ({ ...q, closesAt: q.to, trades: q.trades.filter((t) => t.seenNo! < q.to) })],
  ])(
    'the same histories notice a judge for whom %s',
    (_name, twist) => {
      const { wrong } = examine(1, 800, twist);
      expect(wrong.length).toBeGreaterThan(0);
    },
    600_000,
  );
});

describe('single histories', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const quarter = parseAmount('0.25');
  const four = (v: Amount) => ROUNDINGS.map(() => v);
  const reading = (at: number, held: Amount): Reading => ({ started: at - 5, at, begunNo: at, endedNo: at, total: held });
  const trade = (happened: number, more: Partial<Trade> = {}): Trade => ({
    id: String(happened),
    filled: happened,
    seenNo: happened + 1_000,
    sent: happened - 500,
    sentNo: happened - 500,
    shares: four(quarter),
    here: true,
    ...more,
  });
  const day = {
    from: 0,
    to: 24 * HOUR,
    now: 27 * HOUR,
    closesAt: 25 * HOUR,
    confirmMs: 10 * MINUTE,
    knownUpTo: Number.POSITIVE_INFINITY,
    underWay: null,
  };
  const ask = (readings: Reading[], trades: Trade[], more: Partial<Question> = {}): Told['verdict'] =>
    judge({ ...day, readings, trades, ...more });

  it('the sums agree: matched, and what that proves always stands next to it', () => {
    const v = ask([reading(10, 0n), reading(HOUR, quarter), reading(26 * HOUR, quarter)], [trade(30 * MINUTE)]);
    expect(v).toMatchObject({ result: 'matched', final: true, difference: 0n, othersPaid: false });
    expect(v.reason).toBe(`${MATCHED} ${CONDITION}`);
    // Before the day is over it only adds up so far.
    const early = ask([reading(10, 0n), reading(HOUR, quarter)], [trade(30 * MINUTE)], { now: 2 * HOUR });
    expect(early).toMatchObject({ result: 'adds_up', final: false });
    // It proves nothing yet, and it does not say that it does.
    expect(early.reason).toBe(MATCHED_SO_FAR);
    expect(MATCHED_SO_FAR).toBe(
      'So far the exchange credited exactly what the trades add up to. What this proves is said when the day is closed.',
    );
  });

  it('a trade without its money: less, with the amount, the time and the trades in it', () => {
    const trades = [trade(HOUR), trade(14 * HOUR + 15 * MINUTE), trade(20 * HOUR)];
    const v = ask(
      [
        reading(10, 0n),
        reading(14 * HOUR + 10 * MINUTE, quarter),
        reading(14 * HOUR + 20 * MINUTE, quarter),
        reading(14 * HOUR + 31 * MINUTE, quarter),
        reading(26 * HOUR, 2n * quarter),
      ],
      trades,
    );
    expect(v).toMatchObject({ result: 'mismatch', final: true, difference: -quarter });
    expect(v.changes).toMatchObject([{ kind: 'less', amount: quarter, trades: [{ id: trades[1]!.id }] }]);
    expect(v.reason).toBe(
      '0.25 USDC less than your trades, between 1970-01-01 14:09 and 14:31 UTC. The trade in that time was not paid in full.',
    );
  });

  it('money without a trade: more, and the days after it start from there', () => {
    const readings = [reading(10, 0n), reading(5 * HOUR, quarter), reading(6 * HOUR, quarter), reading(26 * HOUR, quarter)];
    expect(ask(readings, [])).toMatchObject({ result: 'mismatch', changes: [{ kind: 'more', amount: quarter, trades: [] }] });
    // The next day: what came before is no difference of that day, and it is said that others pay too.
    const next = { from: 24 * HOUR, to: 48 * HOUR, closesAt: 49 * HOUR, now: 51 * HOUR };
    const v = ask([...readings, reading(31 * HOUR, 2n * quarter), reading(50 * HOUR, 2n * quarter)], [trade(30 * HOUR)], next);
    expect(v).toMatchObject({ result: 'matched', othersPaid: true });
    expect(v.reason).toContain('Others have paid this address');
  });

  it('money from elsewhere that covers a missing payment: seen when a reading falls between them, and otherwise the sum is right', () => {
    const trades = [trade(10 * HOUR)];
    const end = [reading(11 * HOUR, quarter), reading(26 * HOUR, quarter)];
    const between = [reading(3 * HOUR, quarter), reading(4 * HOUR, quarter)];
    expect(ask([reading(10, 0n), ...between, ...end], trades).changes.map((c) => c.kind)).toEqual(['more', 'less']);
    expect(ask([reading(10, 0n), ...end], trades)).toMatchObject({ result: 'matched', othersPaid: false });
  });

  it('desk 5006: money from elsewhere, a server that stands still, and an unpaid trade stamped 43 seconds too early', () => {
    const share = parseAmount('0.00309626');
    const later = parseAmount('0.0002377');
    const at = (started: number, end: number, no: number, held: Amount): Reading => ({
      started,
      at: end,
      begunNo: no,
      endedNo: null,
      total: held,
    });
    const readings = [
      at(0, 3, 34, 0n),
      at(33, 42, 35, 0n),
      at(281, 287, 37, share),
      at(20_643, 20_647, 40, share + later),
      at(26 * HOUR, 26 * HOUR + 3, 46, share + later),
    ];
    const trades = [
      trade(-25_659, { seenNo: 39, sent: 231, sentNo: null, shares: four(share) }),
      trade(-12_893, { seenNo: 42, sent: 20_079, sentNo: null, shares: four(later) }),
    ];
    // The money came 281 ms after the first reading, and the trade right after it. No reading can say which was first. The sum is right.
    expect(ask(readings, trades, { from: -HOUR })).toMatchObject({ result: 'matched' });
  });

  it('an unpaid trade right after midnight that is stamped 30 seconds early is said in the day that it belongs to', () => {
    const night = 24 * HOUR;
    const trades = [trade(night + 5_000), trade(night + 15_000, { filled: night - 15_000 }), trade(36 * HOUR)];
    const readings = [
      reading(night - MINUTE, 0n),
      reading(night + 10_000, quarter),
      reading(night + 20_000, quarter),
      reading(night + 11 * MINUTE, quarter),
      reading(50 * HOUR, 2n * quarter),
    ];
    const second = { from: night, to: 48 * HOUR, closesAt: 49 * HOUR, now: 51 * HOUR };
    for (const more of [{ now: 27 * HOUR }, second])
      expect(
        ask(
          readings.filter((x) => x.at <= more.now),
          trades.filter((t) => t.seenNo! <= more.now),
          more,
        ),
      ).toMatchObject({
        result: 'mismatch',
        difference: -quarter,
        changes: [{ kind: 'less', amount: quarter, trades: [{ id: trades[1]!.id }] }],
      });
  });

  it('a day that is over is compared up to its end: what comes in the hour before it closes belongs to the next one', () => {
    const readings = [
      reading(10, 0n),
      reading(23 * HOUR, quarter),
      reading(24 * HOUR + MINUTE, quarter),
      reading(24 * HOUR + 5 * MINUTE, 5n * quarter),
      reading(24 * HOUR + 17 * MINUTE, 5n * quarter),
    ];
    const v = ask(readings, [trade(HOUR)], { now: 24 * HOUR + 30 * MINUTE });
    expect(v).toMatchObject({ result: 'adds_up', difference: 0n, to: 24 * HOUR + MINUTE });
    // Everything until now has it.
    expect(ask(readings, [trade(HOUR)], { to: 24 * HOUR + 30 * MINUTE, now: 24 * HOUR + 30 * MINUTE })).toMatchObject({
      result: 'mismatch',
      difference: 4n * quarter,
    });
  });

  it('a clock that is behind does not put a trade after a reading that already holds it', () => {
    // The unpaid one of day 1, and a paid one of day 2, whose fee is in a reading that our clock dates a minute before it. The latest
    // that the reading can be from is five minutes more, so that trade can be in it.
    const night = 24 * HOUR;
    const trades = [trade(night - 5 * MINUTE), trade(night + 62 * MINUTE)];
    const late = night + 62 * MINUTE + 500;
    const readings = [
      reading(10, 0n),
      { started: late - MINUTE, at: late - MINUTE + LAG, begunNo: late, endedNo: late + 5, total: quarter },
      reading(night + 2 * HOUR, quarter),
      reading(night + 2 * HOUR + 15 * MINUTE, quarter),
    ];
    expect(ask(readings, trades)).toMatchObject({ result: 'mismatch', changes: [{ kind: 'less', amount: quarter }] });
  });

  it('a reading is passed over while a trade could be on either side of it', () => {
    // Sent before the reading, stored after it, and stamped before it: nobody knows.
    const slow = trade(HOUR, { seenNo: HOUR + 5 * MINUTE });
    const readings = [reading(10, 0n), reading(HOUR + MINUTE, 0n), reading(HOUR + 2 * MINUTE, quarter)];
    expect(ask([...readings, reading(26 * HOUR, quarter)], [slow])).toMatchObject({ result: 'matched' });
    expect(ask(readings, [slow], { now: 2 * HOUR })).toMatchObject({ result: 'pending', from: 10, to: 10 });
    // A time stamp that is too early does not put a trade into a reading from before its order.
    const early = trade(HOUR - 50_000, { sent: HOUR, sentNo: HOUR, seenNo: HOUR + 2_000 });
    expect(ask([reading(10, 0n), reading(HOUR - 5_000, 0n), reading(26 * HOUR, quarter)], [early])).toMatchObject({ result: 'matched' });
  });

  it('an old total after a trade is waited for, and never held against the desk; a total that stays short is a difference', () => {
    const at = (...readings: Reading[]) => ask([reading(10, 0n), ...readings], [trade(HOUR)], { now: 2 * HOUR });
    const minute = (n: number) => HOUR + n * MINUTE;
    expect(at(reading(minute(2), 0n))).toMatchObject({ result: 'pending', final: false, difference: -quarter });
    expect(at(reading(minute(2), 0n), reading(minute(7), quarter))).toMatchObject({ result: 'adds_up' });
    expect(at(reading(minute(2), quarter), reading(minute(7), 0n), reading(minute(8), quarter))).toMatchObject({ result: 'adds_up' });
    expect(at(reading(minute(2), 0n), reading(minute(13), 0n))).toMatchObject({ result: 'mismatch', difference: -quarter });
  });

  // Catches: a day on which everything was paid is closed as "less than your trades" (seed 284 of the random desks); types and the random
  // histories miss it, because an old answer there is seldom followed by another one about a later trade.
  it('two old answers about two different trades, and nothing read in between: no payment is missing, and one that is missing is said', () => {
    const [first, second] = [trade(2 * HOUR, { shares: four(3n * quarter) }), trade(2 * HOUR + 16 * MINUTE)];
    const readings = [
      reading(10, 0n),
      // Each was asked right after a trade, by a server that didn't have it yet.
      reading(2 * HOUR + 5_000, 0n),
      reading(2 * HOUR + 16 * MINUTE + 5_000, 3n * quarter),
    ];
    const at = (...more: Reading[]) => ask([...readings, ...more], [first, second]);
    expect(at()).toMatchObject({ result: 'pending', changes: [] });
    expect(at(reading(2 * HOUR + 18 * MINUTE, 4n * quarter), reading(26 * HOUR, 4n * quarter))).toMatchObject({
      result: 'matched',
      final: true,
      othersPaid: false,
    });
    // The second one never comes: that is said as soon as no answer can be from before it, with its own amount.
    expect(at(reading(2 * HOUR + 18 * MINUTE, 3n * quarter), reading(2 * HOUR + 24 * MINUTE, 3n * quarter))).toMatchObject({
      result: 'mismatch',
      changes: [{ kind: 'less', amount: quarter }],
    });
  });

  // Catches: the same on a busy day, when each total lacks just the newest trade for longer than a difference waits; no other test trades
  // all the while that the totals are old.
  it('a trade every minute, and each total some seconds old: no payment is missing, and one that is missing is said', () => {
    // No two of them bring the same.
    const trades = Array.from({ length: 30 }, (_, n) => trade(HOUR + n * MINUTE, { shares: four(quarter + BigInt(n)) }));
    const upTo = (n: number) => total(trades.slice(0, n).map((t) => t.shares[0]!));
    const old = trades.map((t, n) => reading(t.filled + 5_000, upTo(n)));
    const last = [reading(HOUR + 40 * MINUTE, upTo(30)), reading(26 * HOUR, upTo(30))];
    for (let n = 1; n <= 30; n += 1)
      expect(ask([reading(10, 0n), ...old.slice(0, n)], trades.slice(0, n), { now: 3 * HOUR })).toMatchObject({
        result: 'pending',
        changes: [],
      });
    expect(ask([reading(10, 0n), ...old, ...last], trades)).toMatchObject({ result: 'matched', final: true, othersPaid: false });
    // The third trade is never paid: said as soon as a total is newer than the trades, and all that is missing is that one.
    const unpaid = trades[2]!.shares[0]!;
    const all = [...old, ...last, reading(HOUR + 52 * MINUTE, upTo(30))];
    const lacks = all.map((r, n) => (n > 2 ? { ...r, total: r.total - unpaid } : r));
    expect(ask([reading(10, 0n), ...lacks], trades)).toMatchObject({
      result: 'mismatch',
      final: true,
      difference: -unpaid,
      othersPaid: false,
      changes: [{ kind: 'less', amount: unpaid }],
    });
  });

  // Catches: the same when the newest trade carries an earlier time than the one before it and is listed first, so that only the moments
  // they were sent say which one an old total lacks (seed 1568 of the random histories, which the ordinary run doesn't reach).
  it('a trade that is stamped early and listed first is still the newest: a total that lacks only that one is an old answer', () => {
    const pairs = Array.from({ length: 12 }, (_, n) => {
      const at = HOUR + 2 * n * MINUTE;
      return [
        trade(at, { shares: four(quarter + BigInt(2 * n)), seenNo: at + 25_000 }),
        trade(at + 20_000 - 50_000, {
          shares: four(quarter + BigInt(2 * n + 1)),
          sent: at + 20_000,
          sentNo: at + 20_000,
          seenNo: at + 21_000,
        }),
      ];
    });
    const trades = pairs.flat();
    const paid = (n: number) => total(trades.slice(0, n).map((t) => t.shares[0]!));
    const old = pairs.map((_, n) => reading(HOUR + 2 * n * MINUTE + 30_000, paid(2 * n + 1)));
    const readings = [reading(10, 0n), ...old, reading(HOUR + 40 * MINUTE, paid(24)), reading(26 * HOUR, paid(24))];
    expect(ask(readings, trades)).toMatchObject({ result: 'matched', final: true, othersPaid: false });
  });

  it('a total that is smaller than one before it is an old answer, also when it fits all trades we know', () => {
    const readings = [reading(10, 0n), reading(HOUR, quarter), reading(HOUR + MINUTE, 0n)];
    // The trade that brought it is not stored yet, and its order is not known to be open.
    expect(ask(readings, [], { now: HOUR + 2 * MINUTE })).toMatchObject({ result: 'pending', difference: quarter });
  });

  it('money for a trade that is not listed yet is waited for as long as its order is not accounted for', () => {
    const readings = [reading(10, 0n), reading(HOUR, quarter), reading(2 * HOUR, quarter)];
    expect(ask(readings, [], { now: 2 * HOUR, underWay: 30 * MINUTE })).toMatchObject({
      result: 'pending',
      tooMuch: true,
      difference: quarter,
    });
    expect(ask(readings, [], { now: 2 * HOUR })).toMatchObject({ result: 'mismatch', tooMuch: true });
  });

  it('is "not checkable" only when the total could not be read: nothing from before the first trade, or a whole day without one', () => {
    const v = ask([reading(2 * HOUR, quarter), reading(26 * HOUR, quarter)], [trade(HOUR)]);
    expect(v).toMatchObject({ result: 'not_checkable', final: true });
    const always = trade(HOUR, { seenNo: 60 * HOUR });
    expect(ask([reading(10, 0n), reading(50 * HOUR, quarter)], [always], { now: 51 * HOUR })).toMatchObject({ result: 'not_checkable' });
    // Nobody read it at all: that is not known yet, however late it is.
    expect(ask([reading(10, 0n)], [trade(HOUR)], { now: 90 * HOUR })).toMatchObject({ result: 'pending', final: false });
  });

  it('one order is never listed, its money comes, and five ordinary days follow: each of them matches, and nobody else is said to have paid', () => {
    // The money of the unlisted trade at 10:00 of day 1, and a trade of 0.25 at noon of every day.
    const trades = [0, 1, 2, 3, 4, 5].map((n) => trade(n * 24 * HOUR + 12 * HOUR));
    const readings = [reading(10, 0n)];
    for (let hour = 1; hour < 7 * 24; hour += 1) {
      const paid = BigInt(trades.filter((t) => t.filled < hour * HOUR + 30 * MINUTE).length + (hour >= 10 ? 3 : 0));
      readings.push(reading(hour * HOUR + 30 * MINUTE, paid * quarter));
    }
    const neverListed = [{ from: 10 * HOUR, to: 10 * HOUR + 20 * MINUTE }];
    const of = (n: number, more: Partial<Question> = {}) => {
      const times = {
        from: n * 24 * HOUR,
        to: (n + 1) * 24 * HOUR,
        closesAt: (n + 1) * 24 * HOUR + HOUR,
        now: (n + 1) * 24 * HOUR + 3 * HOUR,
      };
      return ask(
        readings.filter((x) => x.at <= times.now),
        trades.filter((t) => t.seenNo! <= times.now),
        { ...times, neverListed, ...more },
      );
    };
    // Its own day is never certain: that order holds it.
    expect(of(0, { underWay: 10 * HOUR })).toMatchObject({ result: 'pending', difference: 3n * quarter });
    for (const n of [1, 2, 3, 4, 5]) {
      const v = of(n);
      expect(v).toMatchObject({ result: 'matched', final: true, difference: 0n, earned: quarter, changes: [], othersPaid: false });
      expect(v.reason).toBe(`${MATCHED} ${CONDITION}`);
      // Without knowing of that order, it would say that others have paid.
      expect(of(n, { neverListed: [] })).toMatchObject({ result: 'matched', othersPaid: true });
    }
  });

  it('the closing reading already holds money of a trade that no list shows yet: the day is not final before all trades up to it are known', () => {
    // Not paid at 23:55. Nothing is read until 01:00, and at 00:59 an order of the same size traded.
    const [unpaid, late] = [trade(23 * HOUR + 55 * MINUTE), trade(24 * HOUR + 59 * MINUTE, { seenNo: 25 * HOUR + 4 * MINUTE })];
    const readings = [reading(10, 0n), reading(12 * HOUR, 0n), reading(25 * HOUR + 10, quarter)];
    const times = { now: 25 * HOUR + 2 * MINUTE };
    expect(ask(readings, [unpaid], { ...times, knownUpTo: 24 * HOUR + 58 * MINUTE })).toMatchObject({
      result: 'pending',
      final: false,
      difference: 0n,
    });
    // What it would say otherwise.
    expect(ask(readings, [unpaid], times)).toMatchObject({ result: 'matched', final: true });
    // As soon as the trade is known, the payment that is missing is said.
    const later = [...readings, reading(25 * HOUR + 10 * MINUTE, quarter), reading(25 * HOUR + 25 * MINUTE, quarter)];
    expect(ask(later, [unpaid, late], { now: 25 * HOUR + 30 * MINUTE })).toMatchObject({
      result: 'mismatch',
      final: true,
      difference: -quarter,
    });
  });

  it('"the sums agree" names the rounding beside it, and never stands where the total was not read before the first trade', () => {
    const uneven = [parseAmount('0.123456789'), parseAmount('0.12345678'), parseAmount('0.123456'), parseAmount('0.12345678')];
    const rounded = ask([reading(10, 0n), reading(2 * HOUR, uneven[2]!)], [trade(HOUR, { shares: uneven })], {
      now: 3 * HOUR,
      underWay: HOUR + 5,
    });
    expect(rounded.result).toBe('pending');
    expect(rounded.reason).toMatch(/^The sums agree, but .* rounds each share down to 6 decimals/);
    const unread = ask([reading(3 * HOUR, quarter), reading(26 * HOUR, quarter)], [trade(HOUR)], { underWay: 2 * HOUR });
    expect(unread).toMatchObject({ result: 'not_checkable' });
  });

  it('a reduce-only order whose size nobody can explain is an exception, and only where the two readings can hold its money', () => {
    const readings = [reading(10, 0n), reading(HOUR, quarter), reading(23 * HOUR, quarter), reading(26 * HOUR, quarter)];
    const of = (from: number, to: number, last = 24 * HOUR) =>
      ask(readings, [trade(30 * MINUTE)], { unsure: [{ from, to }], to: last, closesAt: last + HOUR });
    expect(of(5 * HOUR, 6 * HOUR)).toMatchObject({ result: 'matched', final: true, except: true });
    expect(of(5 * HOUR, 6 * HOUR).reason).toBe(`${MATCHED} ${CONDITION_EXCEPT}`);
    // After midnight, but before the reading that closes the day.
    expect(of(25 * HOUR, 25 * HOUR + MINUTE).reason).toBe(`${MATCHED} ${CONDITION_EXCEPT}`);
    expect(of(27 * HOUR, 28 * HOUR).reason).toBe(`${MATCHED} ${CONDITION}`);
  });

  it('its money can have come on either side of midnight: neither day is called wrong because of it, and neither closes', () => {
    const DAYS = 24 * HOUR;
    // Read at 23:50 and at 00:10. The order that is never listed was placed at 23:58.
    const trades = [trade(12 * HOUR), trade(DAYS + 12 * HOUR), trade(2 * DAYS + 12 * HOUR)];
    const readings = [reading(10, 0n)];
    for (let t = 30 * MINUTE; t < 4 * DAYS; t += 20 * MINUTE)
      readings.push(reading(t, BigInt(trades.filter((x) => x.filled < t).length + (t > DAYS - 2 * MINUTE ? 1 : 0)) * quarter));
    const neverListed = [{ from: DAYS - 2 * MINUTE, to: DAYS - MINUTE }];
    const of = (n: number, more: Partial<Question> = {}) =>
      ask(readings, trades, {
        from: n * DAYS,
        to: (n + 1) * DAYS,
        closesAt: (n + 1) * DAYS + HOUR,
        now: 4 * DAYS,
        neverListed,
        ...more,
      });
    expect(of(1)).toMatchObject({ result: 'pending', final: false, difference: quarter, othersPaid: false });
    // A trade of the same size after midnight is not paid: the sums agree, and nobody else paid. That proves nothing.
    const covered = ask(readings, [trades[0]!, trade(DAYS + 5 * MINUTE), trades[1]!, trades[2]!], {
      from: DAYS,
      to: 2 * DAYS,
      closesAt: 2 * DAYS + HOUR,
      now: 4 * DAYS,
      neverListed,
    });
    expect(covered).toMatchObject({ result: 'pending', final: false, difference: 0n, changes: [], othersPaid: false });
    expect(covered.reason).toContain('could hide a payment that is missing');
    expect(of(1).reason).toContain('Hyperliquid has never listed all trades of an order from that time');
    expect(of(2)).toMatchObject({ result: 'matched', final: true, difference: 0n, othersPaid: false });
    // A payment that is missing on that day is still said.
    const short = readings.map((r) => (r.at > DAYS + 12 * HOUR ? { ...r, total: r.total - quarter } : r));
    const v = ask(short, trades, { from: DAYS, to: 2 * DAYS, closesAt: 2 * DAYS + HOUR, now: 4 * DAYS, neverListed });
    expect(v).toMatchObject({ result: 'mismatch', final: true });
    expect(v.changes.map((c) => [c.kind, c.unlisted])).toEqual([
      ['more', true],
      ['less', false],
    ]);
  });

  it('one way of rounding has to explain all trades', () => {
    const uneven = [parseAmount('0.123456789'), parseAmount('0.12345678'), parseAmount('0.123456'), parseAmount('0.12345678')];
    const trades = [trade(HOUR, { shares: uneven }), trade(3 * HOUR, { shares: uneven })];
    const held = (a: number, b: number) =>
      ask(
        [
          reading(10, 0n),
          reading(2 * HOUR, uneven[a]!),
          reading(26 * HOUR, uneven[a]! + uneven[b]!),
          reading(27 * HOUR, uneven[a]! + uneven[b]!),
        ],
        trades,
      );
    expect(held(1, 1)).toMatchObject({ result: 'matched' });
    expect(held(1, 1).reason).toContain('8 decimals');
    expect(held(2, 2)).toMatchObject({ result: 'matched' });
    expect(held(1, 2).result).toBe('mismatch');
  });
});
