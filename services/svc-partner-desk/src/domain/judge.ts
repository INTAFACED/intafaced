import { formatAmount, mul, type Amount } from '@intafaced/money-math';
import type { StatementResult } from '@intafaced/partner-desk-contract';
import { WHOLE } from './split.js';
import { sure } from '@intafaced/feature-kit';

/**
 * Compares two sums: what the trades of an address earned, and what the venue credited to it. It knows no clock, no database and no
 * venue, only what they said.
 *
 * The venue has one running total per address, and it only grows. At a reading of it, all trades we know are either in it or not:
 * see `cleanOnes`. A reading that some trade could be on either side of says nothing, and the next one is taken. At all others the total
 * minus the trades must stay what it was. If it changes, that is money too much or too little, and it is said with its amount, the
 * time in which it changed, and the trades in that time.
 *
 * It does not say which single trade was paid. If somebody else pays the same address exactly what a trade should have brought,
 * nobody can see that from the total. That is why `CONDITION` always stands next to a match.
 */
export const MATCHED = 'The exchange credited exactly what the trades add up to.';
/** While a period runs, a trade that is listed late can still change it. So this proves nothing, and it does not say that it does. */
export const MATCHED_SO_FAR =
  'So far the exchange credited exactly what the trades add up to. What this proves is said when the day is closed.';
/** On a day with a reduce-only order whose size nobody can explain. The orders are named beside it. */
export const CONDITION_EXCEPT = 'This proves each trade as long as only INTAFACED pays this address, except for the orders named here.';
export const CONDITION = 'This proves each trade as long as only INTAFACED pays this address.';

/** A trade can carry a time up to this much before it happened, and hardly ever one after it. */
export const CLOCK_MARGIN_MS = 60_000;
const LATE_STAMP_MS = 1_000;

const trimTo = (v: Amount, decimals: number): Amount => v - (v % 10n ** BigInt(18 - decimals));

/**
 * External, open question P2: how the venue rounds each share of a fee is not documented. These are the ways it may do it.
 * Whichever it is, it must be the same one for every trade.
 */
export const ROUNDINGS = [
  { name: 'exact', words: null },
  { name: 'floor8', words: 'Hyperliquid rounds each share down to 8 decimals, and that is all of the difference.' },
  { name: 'floor6', words: 'Hyperliquid rounds each share down to 6 decimals, and that is all of the difference.' },
  { name: 'nominal8', words: 'Hyperliquid takes each share from the fee before rounding it, and that is all of the difference.' },
] as const;

/** One share under each way of rounding, in the order of `ROUNDINGS`. */
export function roundedShares(trade: {
  price: Amount;
  size: Amount;
  feeTenthsBp: number;
  fee: Amount;
  share: number;
  amount: Amount;
}): Amount[] {
  const nominal = (mul(trade.price, trade.size) * BigInt(trade.feeTenthsBp)) / 100_000n;
  const base = trimTo(nominal, 6) === trade.fee ? nominal : trade.fee;
  return [trade.amount, trimTo(trade.amount, 8), trimTo(trade.amount, 6), trimTo((base * BigInt(trade.share)) / BigInt(WHOLE), 8)];
}

/** One reading of the venue's running total. `begunNo` is its place in the order in which we asked the venue things. */
export interface Reading {
  /** On the venue's clock: no later than it began, and no earlier than it was over. */
  readonly started: number;
  readonly at: number;
  readonly begunNo: number | null;
  /** The same for the moment when it was over. Null: from before that was written down. */
  readonly endedNo: number | null;
  readonly total: Amount;
}
export interface Trade {
  /** Whatever the caller knows it by. */
  readonly id: string;
  /** The time it carries. */
  readonly filled: number;
  /** Its place in the same order as the readings: when we stored it. Null: from before that was written down, so before all of them. */
  readonly seenNo: number | null;
  /** Its order was not sent before this. */
  readonly sent: number;
  /** The place of that moment in the same order as the readings. No clock is needed then. Null: from before that was written down. */
  readonly sentNo: number | null;
  /** The place of the terms that its order carries: it was sent after this, and nobody knows how long after. Null: as for `sentNo`. */
  readonly termsNo?: number | null;
  /** What it should bring this address, in the order of `ROUNDINGS`. */
  readonly shares: readonly Amount[];
  /** Of the desk this statement is for. */
  readonly here: boolean;
}
export interface Question {
  readonly readings: readonly Reading[];
  /** Every trade of every desk that pays this address. */
  readonly trades: readonly Trade[];
  readonly from: number;
  readonly to: number;
  readonly now: number;
  /** A reading from this moment on can close the period: by then the venue has listed its trades. */
  readonly closesAt: number;
  /** An old answer holds a smaller total, and a trade can be listed late. A change counts when it is still there this much later. */
  readonly confirmMs: number;
  /**
   * Every trade that pays this address and happened up to here is known, of whatever desk. A total is read later than what we know of
   * the trades. So nothing is final before this has reached the reading that it is judged by.
   */
  readonly knownUpTo: number;
  /** Since when an order that pays this address is not accounted for. Until it is, money too much can be its trades. */
  readonly underWay: number | null;
  /**
   * The times in which trades happened that the venue names and has never listed. Money that came then without a trade is theirs, not
   * somebody else's.
   */
  readonly neverListed?: readonly { readonly from: number; readonly to: number }[];
  /**
   * The times of reduce-only orders for which the venue names a larger size than their trades add up to. Most of them it only shrunk, so
   * nothing waits for them. But if a trade is missing after all, its money can hide a payment that is missing. So they are an exception.
   */
  readonly unsure?: readonly { readonly from: number; readonly to: number }[];
}
/** Money that came without a trade, or a trade without its money. */
export interface Change {
  readonly kind: 'more' | 'less';
  readonly amount: Amount;
  /** Between the last reading that fitted and the first one from which it is certain. Neither is too narrow, whatever our clock says. */
  readonly after: number;
  readonly by: number;
  /** Where these two readings stand among all of them. */
  readonly afterNo: number;
  readonly byNo: number;
  /** All trades in that time. */
  readonly trades: readonly Trade[];
  /** Money that came while trades happened which the venue has never listed: it can be theirs. */
  readonly unlisted?: boolean;
}
export interface Verdict {
  readonly result: Exclude<StatementResult, 'fee_missing'>;
  readonly reason: string;
  /** Nothing that is still expected can change this. */
  readonly final: boolean;
  /** The reading before the period and the one after it: what is shown next to each other. */
  readonly from: number | null;
  readonly to: number | null;
  readonly earned: Amount;
  readonly earnedElsewhere: Amount;
  readonly credited: Amount | null;
  readonly difference: Amount | null;
  readonly changes: readonly Change[];
  /** At some time this address got money that no trade here explains. So it can happen that money from elsewhere hides a missing payment. */
  readonly othersPaid: boolean;
  /** There is money that no trade explains, so far or for good: a trade may be missing. */
  readonly tooMuch: boolean;
  /** How often the total was read in this period. */
  readonly readings: number;
  /** The period, and whatever the two readings around it reach beyond it. Every order in that time concerns this answer. */
  readonly reach: { readonly from: number; readonly to: number };
  /** What this proves is said with an exception: see `Question.unsure`. */
  readonly except: boolean;
  /** What it would have said, had the numbers beside it not contradicted it. That must never happen. */
  readonly contradicted: 'matched' | 'adds_up' | null;
}

interface Clean {
  readonly reading: Reading;
  /** How many of the trades, in the order in which we stored them, are in it. All later ones are not. */
  readonly held: number;
  /** The total minus these trades, under each way of rounding. */
  readonly gaps: readonly Amount[];
}

/**
 * The readings at which no trade was under way, with what is left of the total after the trades.
 *
 * A trade is in a reading when we had stored it before the reading began. It is not in it when its order was made after the reading
 * was over, or the terms that the order carries, or when it carries a later time. If that leaves one trade open, the reading says nothing.
 * `trades` are in the order of `seenNo`.
 */
function cleanOnes(q: Question, trades: readonly Trade[]): Clean[] {
  const sums = [ROUNDINGS.map(() => 0n)];
  for (const t of trades) sums.push(sure(sums.at(-1)).map((s, k) => s + sure(t.shares[k])));
  // From each trade on: the smallest number and the earliest time among all the rest.
  const [firstNo, firstTime] = [[Number.POSITIVE_INFINITY], [Number.POSITIVE_INFINITY]];
  for (let n = trades.length - 1; n >= 0; n -= 1) {
    firstNo.unshift(Math.min(sure(firstNo[0]), sure(trades[n]).sentNo ?? -1));
    firstTime.unshift(Math.min(sure(firstTime[0]), sure(trades[n]).filled - LATE_STAMP_MS));
  }
  const outside = (t: Trade, r: Reading): boolean =>
    t.filled - LATE_STAMP_MS > r.at ||
    (r.endedNo !== null && (t.termsNo ?? -1) > r.endedNo) ||
    (t.sentNo !== null && r.endedNo !== null ? t.sentNo > r.endedNo : t.sent > r.at);
  /** Whether none of the trades from this one on can be in the reading. */
  const noneOf = (from: number, r: Reading): boolean => {
    for (let n = from; n < trades.length; n += 1) {
      if (sure(firstTime[n]) > r.at || (r.endedNo !== null && sure(firstNo[n]) > r.endedNo)) return true;
      if (!outside(sure(trades[n]), r)) return false;
    }
    return true;
  };
  let held = 0;
  let most = 0n;
  return q.readings
    .filter((r) => r.begunNo !== null)
    .sort((a, b) => sure(a.begunNo) - sure(b.begunNo))
    .flatMap((reading): Clean[] => {
      // The total only grows. A smaller one than before is an old answer, whatever it fits.
      if (reading.total < most) return [];
      most = reading.total;
      while (held < trades.length && (sure(trades[held]).seenNo ?? -1) < sure(reading.begunNo)) held += 1;
      return noneOf(held, reading) ? [{ reading, held, gaps: sure(sums[held]).map((s) => reading.total - s) }] : [];
    });
}

interface Line {
  readonly changes: Change[];
  /** The readings at which it was certain what is left. */
  readonly settled: Clean[];
  /** Something changed, and it is too early to say what. */
  open: Clean[];
  readonly start: Amount;
  /** What is left of the total in the end. */
  level: Amount;
  /** How often new trades came in and brought exactly what this way of rounding says. */
  proofs: number;
}

/**
 * All that can really be left of the total at this reading. An answer can be older than its reading, and then it holds everything but the
 * newest trades: with any number of those left out, it can be right. The newest are taken in the order of their times, in the one in which
 * we stored them and in the one in which they were sent, because a trade can carry a time from before it happened.
 */
function canBeLeft(c: Clean, { q, trades, k }: { q: Question; trades: readonly Trade[]; k: number }): Set<Amount> {
  const since = c.reading.started - Math.min(q.confirmMs, q.confirmMs / 2 + CLOCK_MARGIN_MS);
  const newest = trades.slice(0, c.held).filter((t) => Math.max(t.filled, t.sent) > since);
  const left = new Set([sure(c.gaps[k])]);
  for (const list of [newest, newest.toSorted((a, b) => a.filled - b.filled), newest.toSorted((a, b) => a.sent - b.sent)]) {
    let gap = sure(c.gaps[k]);
    for (const t of list.toReversed()) left.add((gap += sure(t.shares[k])));
  }
  return left;
}

const most = (list: readonly Amount[]): Amount | undefined =>
  list.reduce<Amount | undefined>((m, v) => (m === undefined || v > m ? v : m), undefined);
/**
 * What is left at most after readings that each allow for some amounts, one after the other. If one amount fits all of them, it is that one.
 * If not, more than one payment is missing, and what is left only got smaller from each reading to the next. That never says too much, and
 * a later reading says the rest.
 */
function missingAtLeast(allowed: readonly ReadonlySet<Amount>[], level: Amount): Amount | undefined {
  const less = allowed.map((x) => [...x].filter((v) => v < level));
  const same = most(less.at(-1)?.filter((v) => allowed.every((x) => x.has(v))) ?? []);
  if (same !== undefined) return same;
  return less.reduce<Amount | undefined>((before, list) => most(list.filter((v) => before === undefined || v <= before)), undefined);
}

/** Follows what is left of the total through all readings, under one way of rounding. */
function follow(q: Question, { trades, clean, k }: { trades: readonly Trade[]; clean: readonly Clean[]; k: number }): Line {
  const line: Line = {
    changes: [],
    settled: [],
    open: [],
    start: clean[0]?.gaps[k] ?? 0n,
    level: clean[0]?.gaps[k] ?? 0n,
    proofs: 0,
  };
  for (const c of clean) {
    if (c.gaps[k] === line.level) {
      if (c.held > (line.settled.at(-1)?.held ?? c.held)) line.proofs += 1;
      line.settled.push(c);
      line.open = [];
      continue;
    }
    line.open.push(c);
    if (c.reading.started - sure(line.open[0]).reading.at < q.confirmMs) continue;
    // An old answer can only be smaller. So the largest one is the nearest to the truth.
    let now = line.open.reduce((most, x) => (sure(x.gaps[k]) > most ? sure(x.gaps[k]) : most), sure(sure(line.open[0]).gaps[k]));
    if (now > line.level && q.underWay !== null && q.underWay <= c.reading.at) continue;
    if (now < line.level) {
      const left = canBeLeft(c, { q, trades, k });
      // It lacks nothing but trades that are too new for it. The first reading that is newer than they are says whether they were paid.
      if (left.has(line.level)) continue;
      const others = line.open.map((x) => canBeLeft(x, { q, trades, k })).filter((x) => !x.has(line.level));
      now = missingAtLeast(others, line.level) ?? now;
    }
    const before = sure(line.settled.at(-1));
    // Money that a total holds is there, so it came before the first reading that shows it. Money that a total lacks can also be an old
    // answer, so only the last reading is certain.
    const shows = now > line.level ? line.open.filter((x) => x.gaps[k] === now) : [];
    const by = shows[0] ?? c;
    line.changes.push({
      kind: now > line.level ? 'more' : 'less',
      amount: now > line.level ? now - line.level : line.level - now,
      after: before.reading.started,
      by: by.reading.at,
      afterNo: sure(before.reading.begunNo),
      byNo: sure(by.reading.begunNo),
      trades: trades.slice(before.held, by.held),
    });
    line.level = now;
    if (shows.length > 0) line.settled.push(...shows);
    else if (c.gaps[k] === now) line.settled.push(c);
    line.open = c.gaps[k] === now ? [] : [c];
  }
  return line;
}

/** When the total was read this long after the end, and no reading was ever usable, the period is given up. */
const GIVEN_UP_MS = 86_400_000;

export function judge(q: Question): Verdict {
  const trades = [...q.trades].sort((a, b) => (a.seenNo ?? -1) - (b.seenNo ?? -1));
  const clean = cleanOnes(q, trades);
  // Whichever way the venue rounds, it is the same one for every trade. So the one that explains the most is the one it uses:
  // the fewest changes, and then the most trades that brought exactly what it says.
  const lines = ROUNDINGS.map((_, k) => follow(q, { trades, clean, k }));
  const faults = (l: Line): number => l.changes.length + (l.open.length > 0 ? 1 : 0);
  const better = (a: Line, b: Line): boolean => faults(a) < faults(b) || (faults(a) === faults(b) && a.proofs > b.proofs);
  const k = lines.reduce((best, l, n) => (better(l, sure(lines[best])) ? n : best), 0);
  const line = sure(lines[k]);

  const inPeriod = (t: Trade): boolean => t.filled >= q.from && t.filled < q.to;
  const first = trades.findIndex(inPeriod);
  const last = trades.findLastIndex(inPeriod);
  const holdsAll = (c: Clean): boolean => c.held > last;
  // Compared is from the last reading before the period to the first one after it that holds all its trades. Everything that changed in
  // between is said, whichever day its trades carry: a trade right at midnight can stand in both days, and it is named.
  const early = line.settled.filter((c) => first < 0 || c.held <= first);
  const start = early.findLast((c) => c.reading.at <= q.from) ?? early[0] ?? line.settled[0];
  const over = line.settled.find(
    (c) => holdsAll(c) && c.reading.started >= q.to && sure(c.reading.begunNo) >= sure(sure(start).reading.begunNo),
  );
  const end = over ?? line.settled.at(-1);
  const isOver = line.settled.some((c) => c.reading.started >= q.closesAt && holdsAll(c));
  // Final, and only then: see `Question.knownUpTo`.
  const closing = isOver && end !== undefined && q.knownUpTo >= end.reading.at;
  // What does not fit after the end of the period is not a matter of this period.
  const open = over ? [] : line.open;
  // A total can be this much older than its answer. So the money of trades that were never listed can show up that much later.
  const lag = q.confirmMs / 2;
  const nearUnlisted = (from: number, to: number): boolean => (q.neverListed ?? []).some((n) => to >= n.from && from <= n.to + lag);
  const unlisted = (c: Change): boolean => c.kind === 'more' && nearUnlisted(c.after, c.by);
  const changes = line.changes
    .filter((x) => x.afterNo >= sure(sure(start).reading.begunNo) && x.byNo <= sure(sure(end).reading.begunNo))
    .map((c) => ({ ...c, unlisted: unlisted(c) }));
  const sum = (from: number, to: number, only: boolean): Amount =>
    trades.slice(from, to).reduce((s, t) => (only && !t.here ? s : s + sure(t.shares[0])), 0n);
  const othersPaid = line.start > 0n || line.changes.some((c) => c.kind === 'more' && !unlisted(c));

  const compared = start && end ? { from: start.reading.started, to: end.reading.at } : null;
  const reach = { from: Math.min(q.from, compared?.from ?? q.from) - lag, to: Math.max(q.to, compared?.to ?? q.to) };
  const except = (q.unsure ?? []).some((n) => reach.to >= n.from && reach.from <= n.to);

  // While something does not fit, the numbers next to it show just that.
  const shown = closing || changes.length > 0 ? end : (open.at(-1) ?? end);
  const say = (result: Verdict['result'], reason: string, final = false): Verdict => {
    const all = start && shown ? sum(start.held, shown.held, false) : 0n;
    // The one rule that everything above serves: nobody reads that it adds up beside numbers that do not.
    if ((result === 'matched' || result === 'adds_up') && !(start && shown && start.gaps[k] === shown.gaps[k]))
      return { ...say('pending', 'The numbers do not agree yet. They are compared again with the next reading.'), contradicted: result };
    const earned = start && shown ? sum(start.held, shown.held, true) : 0n;
    const credited = start && shown ? shown.reading.total - start.reading.total : null;
    return {
      result,
      reason,
      final,
      from: start?.reading.at ?? null,
      to: shown?.reading.at ?? null,
      earned,
      earnedElsewhere: all - earned,
      credited,
      difference: credited === null ? null : credited - all,
      changes,
      othersPaid,
      tooMuch: changes.some((c) => c.kind === 'more') || line.open.some((c) => sure(c.gaps[k]) > line.level),
      readings: q.readings.filter((r) => r.at >= q.from && r.at < q.to).length,
      reach,
      except,
      contradicted: null,
    };
  };

  const rounding = sure(ROUNDINGS[k]).words === null ? '' : ` ${sure(ROUNDINGS[k]).words}`;
  const others = othersPaid ? ' Others have paid this address at some time, so a missing payment could be covered.' : '';
  const condition = `${except ? CONDITION_EXCEPT : CONDITION}${others}`;
  // Which trades that money belongs to is not known, so also not whether they are of this period. The readings before and after an order
  // can stand on two sides of midnight.
  if (changes.length > 0 && changes.every((c) => c.unlisted)) return say('pending', changes.map(inWords).join(' '));
  if (changes.length > 0) return say('mismatch', `${changes.map(inWords).join(' ')}${others}`, closing);
  if (start && first >= 0 && start.held > first)
    return say('not_checkable', 'The total at Hyperliquid was not read before the first trade of this period.', closing);
  // And when the sums agree, that money can be what hides a payment that is missing. It is the time between the two readings that
  // decides, not whether there is a difference.
  const agrees = changes.length === 0 && open.length === 0;
  if (agrees && compared && nearUnlisted(compared.from, compared.to))
    return say(
      'pending',
      `Hyperliquid has never listed all trades of an order from the time that is compared here, ${between(compared.from, compared.to)}. The sums agree, but the money of those trades could hide a payment that is missing.${rounding}`,
    );
  // The same while such an order is not accounted for yet, also one of another desk that pays this address.
  if (agrees && compared && q.underWay !== null && q.underWay <= compared.to)
    return say(
      'pending',
      `The sums agree, but an order that pays this address is not accounted for yet. Its money could hide a payment that is missing.${rounding}`,
    );
  if (isOver && !closing)
    return say(
      'pending',
      'This period is over, but trades from before the reading that it is compared with can still be listed. As soon as that is certain, it is closed.',
    );
  if (closing) return say('matched', `${MATCHED} ${condition}${rounding}`, true);
  if (open.length === 0 && q.readings.some((r) => r.started >= q.closesAt + GIVEN_UP_MS))
    return say(
      'not_checkable',
      'For a whole day the total at Hyperliquid could not be read at a moment when no trade was under way.',
      true,
    );
  if (!end || !start) return say('pending', 'The total at Hyperliquid has not been read yet.');
  if (open.length > 0)
    return say(
      'pending',
      'The total at Hyperliquid does not fit the trades just now. That can be an old answer or a trade that is listed late. It is read again for some minutes before anything is said.',
    );
  if (!holdsAll(end)) return say('pending', 'The newest trades are not in a reading of the total yet. They come with the next one.');
  return say('adds_up', `${MATCHED_SO_FAR}${rounding}`);
}

const at = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
/** "between 2026-12-24 14:10 and 14:20 UTC": the day is said twice only when it is another one. */
export function between(after: number, by: number): string {
  const [a, b] = [at(after), at(by + 59_999)];
  return `between ${a} and ${a.slice(0, 10) === b.slice(0, 10) ? b.slice(11) : b} UTC`;
}
/** A change the way a leader would say it. */
export function inWords(c: Change): string {
  const what = `${formatAmount(c.amount)} USDC ${c.kind} than your trades, ${between(c.after, c.by)}.`;
  if (c.unlisted) return `${what} Hyperliquid has never listed all trades of an order from that time, so this can be their money.`;
  return c.kind === 'more'
    ? `${what} Somebody else paid this address, or a trade is missing here.`
    : `${what} ${c.trades.length === 1 ? 'The trade' : `One or more of the ${c.trades.length} trades`} in that time ${c.trades.length === 1 ? 'was' : 'were'} not paid in full.`;
}
