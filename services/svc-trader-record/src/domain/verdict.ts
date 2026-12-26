import type { Check, RecordResult } from '@intafaced/trader-record-contract';
import { abs, Balances, floorCent, ZERO, type Amount } from '../money.js';
import type { VolumeRule } from '../venue/markets.js';
import type { Snapshot } from '../venue/snapshot.js';
import { arrange } from './arrange.js';
import { compareDust, compareLabels, compareResults, compareTwaps, dustSlack } from './checks.js';
import { notional, rawMoves, sizeChange, type Event, type Funding, type Transfer } from './events.js';
import {
  dateOf,
  DAY,
  fail,
  isFill,
  isTransfer,
  atTime,
  iso,
  LAST_DIGIT,
  nearest,
  nextMidnight,
  noEvidence,
  onDay,
  pass,
  show,
  usd,
  type Finding,
  type IsShown,
  type Problem,
  type Proofs,
  type Want,
} from './evidence.js';
import { accountAtEnd, type End } from './end.js';
import { compareFees, volumesBefore, type Split } from './fees.js';
import { checkFunding } from './funding.js';
import { compareTransfers, stakedBeforeTheList } from './transfers.js';
import { sure } from '@intafaced/feature-kit';

export interface Verdict {
  readonly completeness: RecordResult['completeness'];
  /** Every check agrees. Nothing else makes a record fit to be signed. */
  readonly signable: boolean;
  readonly checks: Check[];
  readonly problem: Problem | null;
  /** From where the account is followed: nothing at all, or a moment when only USDC was held. Null: there is no such place. */
  readonly start: { readonly t: number; readonly cash: Balances } | null;
  /** First moment of the rows. */
  readonly from: number;
  /** In the order they happened, before `end`. From `start` on, or all of them when there is none. */
  readonly events: readonly Event[];
  /** The same, also from before `start` and from after `end`. */
  readonly all: readonly Event[];
  /** Where the record ends, and what the account was then. */
  readonly end: End;
  /** How fees are split between the venue and an app, where only the venue says so. */
  readonly split: Split;
  /** By how much the funding in it could be off, all together. */
  readonly fundingRoom: Amount;
  /** By how much the dollars could be off: the venue rounds the price of the last crumbs of a coin that it sells. */
  readonly dollarsRoom: Amount;
  /** The part of it from before the first row, which makes the dollars at the start uncertain as well. */
  readonly startRoom: Amount;
  /**
   * Of a record that starts from a value the venue published: how many of each coin there are more or fewer now than its list leads to. That
   * decides whether only USDC was held at the start, and it rests on one answer. Null: it starts at nothing.
   */
  readonly coins: string | null;
  /** What was looked up and did not fit. */
  readonly suspects: readonly Want[];
  /** What has not been looked up yet and could still bear something out. */
  readonly wants: readonly Want[];
  /** What an overview that is not signed would like to know. */
  readonly estimates: readonly Want[];
}

export interface Question {
  readonly address: string;
  /** Up to the snapshot, that moment included. */
  readonly events: readonly Event[];
  /** What has happened since. The venue's figures are read a moment after the snapshot and may have some of it. */
  readonly since: readonly Event[];
  readonly now: Snapshot;
  /** The caller wants the rows to start here or later. */
  readonly askedFrom: number | null;
  readonly label: (coin: string) => string;
  readonly volumeRule: (coin: string) => VolumeRule;
  /** The last digit a price of this market can have. */
  readonly priceUnit: (coin: string) => Amount | null;
  /** The smallest part of a coin that the chain counts. */
  readonly coinUnit: (token: string) => Amount | null;
  /** The markets that lead from a coin to dollars. */
  readonly route: (token: string) => readonly string[] | null;
  readonly proofs: Proofs;
}

const HOUR = 3_600_000;
const sumOf = (events: readonly Event[]): Balances => {
  const total = new Balances();
  for (const event of events) total.addAll(rawMoves(event));
  return total;
};
const least = (a: Amount, b: Amount): Amount => (a < b ? a : b);
const minus = (a: Balances, b: Balances): Balances => {
  const left = new Balances();
  for (const token of new Set([...a.by.keys(), ...b.by.keys()])) left.add(token, a.get(token) - b.get(token));
  return left;
};
/** On real accounts all of it adds up exactly, but for the rounded price of what the venue sells of the last crumbs of a coin. */
const differs = (left: Balances, events: readonly Event[]): [string, Amount][] => {
  const slack = dustSlack(events);
  return [...left.by].filter(([token, amount]) => abs(amount) > (token === 'USDC' ? slack : ZERO));
};

/**
 * Decides whether a record can be signed. The whole history is judged, whatever start is asked for: asking for less can shorten a record
 * that holds, and never makes one hold.
 *
 * It is to be right against the mistakes that really happen: rows of the venue that are missing, doubled, late, cut off or of a new kind,
 * answers that don't fit together, the trader, and ourselves. Not against an exchange that tells the same wrong story everywhere, and the
 * file says so. Each check holds the venue's lists against another figure: positions stated with each trade and each funding payment, the
 * traded amount of the whole life and of each of the last days, the money paid in less paid out at a hundred moments, the lists of other
 * addresses, and Arbitrum. A figure that is not there is not a pass.
 *
 * The record ends at a midnight, and what came after it is judged as well: only today's figures show whether something is missing.
 */
export function judge({
  address,
  events: given,
  since,
  now,
  askedFrom,
  label,
  volumeRule,
  priceUnit,
  coinUnit,
  route,
  proofs,
}: Question): Verdict {
  const wants: Want[] = [];
  const arranged = arrange(given, priceUnit);
  const all = arranged.events;
  const fills = all.filter(isFill);
  const firstFill = fills[0]?.t ?? null;
  const cashNow = now.cash;
  const end = accountAtEnd({ events: all, now, route, proofs, wants });
  // --- entries: we know what each of them does
  const unknown = [...new Set(all.filter((e): e is Transfer => isTransfer(e) && !e.known).map((e) => e.note))];
  const firstUnknown = all.find((e) => isTransfer(e) && !e.known);
  // Results in another coin than USDC are neither dollars nor a coin that was bought. We have never seen a real account with them.
  const foreign = all.find(
    (e) => (e.kind === 'funding' ? e.token : isFill(e) && e.market.kind === 'perp' ? e.market.token : 'USDC') !== 'USDC',
  );
  const foreignNow = now.positions.find((p) => p.token !== 'USDC');
  const entries: Finding = ((): Finding => {
    if (unknown.length > 0)
      return fail(`Hyperliquid lists entries we do not understand: ${unknown.join(', ')}.`, { at: iso(sure(firstUnknown).t) });
    if (foreign !== undefined && !isTransfer(foreign))
      return noEvidence(
        `${label(foreign.coin)} is a market whose results are paid in ${foreign.kind === 'fill' ? foreign.market.token : foreign.token} and not in USDC. We do not sign records with such markets yet.`,
        [],
        iso(foreign.t),
      );
    if (foreignNow !== undefined)
      return noEvidence(
        `${label(foreignNow.coin)} is a market whose results are paid in ${foreignNow.token} and not in USDC. We do not sign records with such markets yet.`,
      );
    return pass('We know what every kind of entry in it does.');
  })();

  // --- trades: each follows on from the one before, and the last leads to what is held now
  const heldNow = new Map(now.positions.map((p) => [p.coin, p.size]));
  const opening = new Map(arranged.opening);
  for (const [coin, size] of heldNow) if (!arranged.end.has(coin) && size !== ZERO) opening.set(coin, size);
  const judgeTrades = (): Finding => {
    const [gap] = arranged.gaps;
    if (gap !== undefined) {
      const { t, coin, expected, found } = gap;
      const others = arranged.gaps.length - 1;
      const more = others === 0 ? '' : ` The same is so in ${others === 1 ? '1 other place' : `${others} other places`}.`;
      const says = `On ${atTime(t)} Hyperliquid counts ${show(found)} ${label(coin)}, but the trades it lists before that lead to ${show(expected)}. So at least one is missing.${more}`;
      return fail(says, { at: iso(t), market: label(coin), expected: show(expected), found: show(found) });
    }
    for (const [coin, size] of arranged.end) {
      const venue = heldNow.get(coin) ?? ZERO;
      if (venue === size) continue;
      const at = iso(sure(fills.findLast((f) => f.coin === coin)).t);
      const says = `Hyperliquid counts a position of ${show(venue)} ${label(coin)} now. The trades it lists lead to ${show(size)}.`;
      return fail(says, { at, market: label(coin), expected: show(size), found: show(venue) });
    }
    if (arranged.tangled.length > 0)
      return noEvidence(`On ${atTime(sure(arranged.tangled[0]))} there are too many trades at once to tell their order.`);
    return (
      compareDust(fills, label) ??
      compareTwaps(followed.filter(isFill), { start: start?.t ?? null, until: now.at, label, proofs }) ??
      compareLabels(followed.filter(isFill), label) ??
      pass((isShown) => {
        const n = fills.filter((f) => isShown(f.t)).length;
        const has = n === 0 ? 'no trades' : n === 1 ? '1 trade' : `${n} trades`;
        return `Each trade follows on from the one before, and the last leads to what is held now. This file has ${has}.`;
      })
    );
  };

  // --- the account's value at moments when only USDC was held: no price is in it, so it has to be our balance
  const total = sumOf(all);
  const difference = minus(cashNow, total);
  const off = differs(difference, all);
  const adds = off.length === 0;
  // Staking from before the venue's list of entries has any: from the beginning it cannot all be there, from a later moment it can.
  const old = stakedBeforeTheList(all, proofs.staking);
  const oldStaking = old !== null && old.t < now.at - HOUR ? old.t : null;
  const fromNothing = adds && opening.size === 0 && oldStaking === null;
  // What is staked is in the value the venue publishes. After such an entry a value that is not our balance says nothing.
  const points = pointsOf(all, { now, before: fromNothing ? new Balances() : difference, opening }).filter(
    (p) => p.matches || oldStaking === null || p.t < oldStaking,
  );
  const badPoint = points.find((p) => !p.matches);

  // --- volume of the whole life, and of each of the last days
  const { life, days, together } = compareVolume(all, { since, now, ruleOf: volumeRule });

  // --- where the record can start
  let start: Verdict['start'] = null;
  let from = all[0]?.t ?? now.at;
  let startFinding: Finding;
  const olderGone = opening.size > 0 || life.venue > life.ours || oldStaking !== null;
  // That something is gone does not say what. When a position was there before the first trade that is listed, it is the oldest ones. A hole
  // between two trades is another thing, and then the oldest can all be there.
  const [hole] = arranged.gaps;
  if (fromNothing) {
    start = { t: 0, cash: new Balances() };
    startFinding = pass('It starts at nothing, before the first deposit.');
  } else if (!olderGone) startFinding = noEvidence('What Hyperliquid lists does not add up from its first entry on.');
  else {
    // The balance is only known from the figures of today. It needs a figure of the venue from back then as well. And fees go by what was
    // traded in the two weeks before, so those have to be there too.
    const before = volumesBefore({ all: fills, whole: false, now, volumeRule });
    const anchor = points.find((p) => before(Math.floor(p.t / DAY)) !== null && (oldStaking === null || p.t > oldStaking));
    const firstDay = days.find((d) => firstFill !== null && d.at >= nextMidnight(firstFill))?.at;
    if (anchor === undefined || badPoint !== undefined || firstDay === undefined)
      startFinding = noEvidence(
        oldStaking !== null
          ? 'It cannot start at the first deposit, because of the staking that the list of entries lacks. A later start needs a moment at which Hyperliquid published the value of the account while only USDC was held. There is none.'
          : hole !== undefined
            ? `At least one trade from before ${atTime(hole.t)} is missing from the middle of the list. With such a hole we sign nothing, also not from a later day.`
            : badPoint !== undefined
              ? 'Hyperliquid counts more than it lists, and the values it published for the account do not fit its list. So nothing shows where a record could start.'
              : `Hyperliquid ${opening.size > 0 ? 'no longer lists the oldest trades' : 'counts more trades than it lists'}. A later start needs a moment at which it published the value of the account while only USDC was held, two weeks or more after the first trade it lists. There is none we can use.`,
      );
    else {
      start = { t: anchor.t, cash: new Balances() };
      start.cash.add('USDC', anchor.venue);
      from = Math.max(nextMidnight(anchor.t), firstDay);
      startFinding = pass(
        `On ${atTime(anchor.t)} only USDC was held, and Hyperliquid published the value of the account: ${show(anchor.venue)}.`,
      );
    }
  }
  // Asked for a day before the first event, the whole record is the answer.
  const later = askedFrom === null ? from : Math.max(from, nextMidnight(askedFrom));
  if (later >= end.t && startFinding.outcome === 'passed')
    startFinding = noEvidence(
      `A record ends on ${atTime(end.t)} now, and this one can only start on ${atTime(later)}. Ask again after ${atTime(later + 25 * HOUR)}.`,
    );
  const followed = start === null ? all : all.filter((e) => e.t > start.t);
  const fromStart = start !== null && start.t > 0;

  // --- money: everything that happened adds up to what is there now, for each coin
  const judgeMoney = (): Finding => {
    if (badPoint)
      return fail(
        `On ${atTime(badPoint.t)} Hyperliquid counts ${usd(badPoint.venue)} in the account. ${fromNothing ? 'What it lists adds up to' : 'Counted back from today, what it lists leads to'} ${usd(badPoint.ours)}.`,
        {
          at: iso(badPoint.t),
          expected: show(badPoint.venue),
          found: show(badPoint.ours),
        },
      );
    if (start === null) {
      if (olderGone) return noEvidence('Without a start there is nothing it could add up from.');
      const [token, amount] = off[0] ?? ['USDC', ZERO];
      return fail(`Hyperliquid counts ${show(amount)} ${token} more now than what happened adds up to. We cannot say where it starts.`, {
        market: token,
        expected: show(cashNow.get(token)),
        found: show(total.get(token)),
      });
    }
    const wrong = differs(minus(minus(cashNow, start.cash), sumOf(followed)), followed);
    if (wrong.length > 0) {
      const [token, amount] = sure(wrong[0]);
      return fail(`Hyperliquid counts ${show(amount)} ${token} more now than what happened adds up to.`, { market: token });
    }
    const also =
      points.length === 0
        ? ''
        : ' It also did at earlier moments when only USDC was held and Hyperliquid published the value of the account.';
    return pass(`Everything that came in, went out, was won, lost and paid adds up to what is there now.${also}`);
  };

  // --- volume
  const inThisFile = (isShown: IsShown): string => {
    const sum = fills.reduce((all, f) => (isShown(f.t) && f.market.token === 'USDC' ? all + notional(f) : all), ZERO);
    return `The trades in this file, with every part of a cent, come to ${usd(sum)}.`;
  };
  const volume = ((): Finding => {
    const badDay = days.find((d) => d.outcome === 'differs' && (firstFill === null || d.at >= nextMidnight(firstFill) || fromNothing));
    if (badDay) {
      const says = `On ${onDay(badDay.at)} Hyperliquid counts ${usd(badDay.venue)} traded. The trades add up to ${usd(badDay.ours)}.`;
      return fail(says, { at: iso(badDay.at), expected: show(badDay.venue), found: show(badDay.ours) });
    }
    // Every day that the venue still counts by itself has to be there, one by one: of all that is judged, whatever start was asked for.
    const has = new Set(days.map((d) => d.at));
    const oldest = Math.floor(now.at / DAY) * DAY - 13 * DAY;
    for (let day = Math.max(oldest, Math.floor(from / DAY) * DAY); day < end.t; day += DAY)
      if (!has.has(day)) return noEvidence(`Hyperliquid gives no traded amount for ${onDay(day)}.`);
    if (fromStart) {
      const inside = days.filter((d) => d.at >= from);
      const open = inside.find((d) => d.outcome !== 'match');
      if (open)
        return noEvidence(
          `We do not know how Hyperliquid counts all trades of ${onDay(open.at)}, so its figure for that day says nothing.`,
        );
      return inside.length === 0
        ? noEvidence('Hyperliquid gives no traded amount for these days.')
        : pass(
            (isShown) =>
              `On each of the last days for which Hyperliquid gives one, the traded amount is its own, to the cent. ${inThisFile(isShown)}`,
          );
    }
    if (now.volume.at < end.t)
      return noEvidence(`Hyperliquid's traded amount of the whole life is from ${atTime(now.volume.at)}, before the record ends.`);
    if (life.matches && together === 'no')
      return noEvidence("Hyperliquid's traded amounts of the whole life and of the day that is still running are from different moments.");
    if (life.matches && together === 'unknown')
      return noEvidence(
        'We do not know how Hyperliquid counts all trades of the day that is still running, so nothing shows how fresh its sum of the whole life is. Ask again when that day is over.',
      );
    if (life.matches)
      return pass(
        (isShown) =>
          `From the first deposit to the moment of reading Hyperliquid counts ${usd(life.venue)} traded. It leaves out parts of a cent in each trade, and counted that way our sum is the same. ${inThisFile(isShown)}`,
      );
    const says = `Hyperliquid counts ${usd(life.venue)} traded in all. The trades add up to ${usd(life.ours)}.`;
    if (start === null && life.venue > life.ours) return noEvidence(`${says} So its list lacks some.`);
    return life.sure
      ? fail(says, { expected: show(life.venue), found: show(life.ours) })
      : noEvidence(`${says} We do not know how it counts yes/no markets.`);
  })();

  const found: { readonly name: Check['name']; readonly finding: Finding }[] = [];
  const problems: Problem[] = [];
  let failed = false;
  const suspects: Want[] = [];
  const add = (name: Check['name'], finding: Finding): void => {
    if (finding.outcome !== 'passed') suspects.push(...(finding.suspects ?? []));
    found.push({ name, finding });
    if (finding.outcome === 'failed') failed = true;
    if (finding.problem) problems.push(finding.problem);
  };
  const kept = followed.filter(isFill);
  add('entries', entries);
  add('trades', judgeTrades());
  const { finding: fees, split } = compareFees({ fills: kept, all: fills, whole: fromNothing, now, label, volumeRule, coinUnit });
  const results = compareResults(followed, { start, now, end, label, unitOf: priceUnit });
  // Where nothing is known to be gone, it can still tell the place of a payment that is missing.
  const fundingFrom = start ?? (olderGone ? null : { t: 0, cash: new Balances() });
  const { finding: funding, room } = fundingFinding(followed, { start: fundingFrom, now, label, proofs, wants });
  const transfers = compareTransfers({ address, events: all, since, now, proofs, wants, start: start?.t ?? 0 });
  add('money', judgeMoney());
  add('results', results);
  add('volume', volume);
  add('fees', fees);
  add('funding', funding);
  add('transfers', transfers);
  add('start', startFinding);

  const signable = found.every(({ finding }) => finding.outcome === 'passed');
  const narrowed = signable && (fromStart || followed.some((e) => e.t < later));
  const isShown = (t: number): boolean => t < end.t && !(narrowed && t < later);
  const checks = found.map(({ name, finding }): Check => ({
    name,
    outcome: finding.outcome,
    says: finding.inFile?.(isShown) ?? finding.says,
  }));
  const isOpen = (c: (typeof checks)[number]): boolean => c.outcome !== 'passed';
  // The one the others hang on is what the person has to hear: a start nobody can prove leaves the money, the fees and the funding open too.
  const roots: readonly string[] = ['entries', 'trades', ...(oldStaking === null ? [] : ['transfers']), 'start'];
  const cause = roots.flatMap((name) => checks.filter((c) => c.name === name && isOpen(c)))[0];
  // Up to the snapshot all funding adds up exactly, but for the crumbs. So what is off inside the period has to be off the other way round
  // outside of it, and it cannot be more than there is room for there.
  const dollarsRoom = dustSlack(followed);
  let [inPeriod, outOfPeriod]: [Amount, Amount] = [ZERO, ZERO];
  for (const [row, off] of room)
    if (row.t < end.t && !(narrowed && row.t < later)) inPeriod += off;
    else outOfPeriod += off;
  return {
    completeness: failed ? 'no_match' : !signable ? 'not_confirmed' : narrowed ? 'complete_from' : 'complete',
    signable,
    checks,
    problem:
      // The first one that says when it was, or else the first one.
      problems.find((p) => p.at !== null) ??
      problems[0] ??
      (signable ? null : { at: null, market: null, expected: null, found: null, says: sure(cause ?? checks.find(isOpen)).says }),
    start: signable ? start : null,
    from: narrowed ? later : (all[0]?.t ?? end.t),
    events: (signable ? followed : all).filter((e) => e.t < end.t),
    all,
    end,
    split,
    fundingRoom: least(inPeriod, outOfPeriod + dollarsRoom),
    dollarsRoom,
    startRoom: narrowed ? dustSlack(followed.filter((e) => e.t < later)) : ZERO,
    coins: fromStart
      ? JSON.stringify(
          [...difference.by]
            .filter(([token, amount]) => token !== 'USDC' && amount !== ZERO)
            .map(([token, amount]) => `${token} ${amount}`)
            .sort(),
        )
      : null,
    suspects,
    // Looking further helps only where nothing is seen to be wrong. Prices are for the overview as well.
    wants: failed ? wants.filter((want) => want.kind === 'close') : wants,
    estimates: signable
      ? []
      : [...end.cash.by].flatMap(([token, amount]) =>
          amount === ZERO ? [] : end.route(token).map((coin): Want => ({ kind: 'estimate', coin })),
        ),
  };
}

/** The judge says what else it needs to see. One answer can lead to the next question. `find`: false when it found nothing new. */
export async function judgeWith(question: Question, find: (wants: readonly Want[]) => Promise<boolean>): Promise<Verdict> {
  let verdict = judge(question);
  while (verdict.wants.length > 0 && (await find(verdict.wants))) verdict = judge(question);
  if (verdict.estimates.length > 0) await find(verdict.estimates);
  return verdict;
}

function fundingFinding(
  events: readonly Event[],
  {
    start,
    now,
    label,
    proofs,
    wants,
  }: { start: Verdict['start']; now: Snapshot; label: (coin: string) => string; proofs: Proofs; wants: Want[] },
): { finding: Finding; room: ReadonlyMap<Funding, Amount> } {
  if (start === null) return { finding: noEvidence('Without a start we do not know what was held at each hour.'), room: new Map() };
  const { rows, problem, open, room } = checkFunding(events, { from: start.t, until: now.at, proofs, wants });
  const found = (finding: Finding) => ({ finding, room });
  /** Its rates and its prices were looked up, and could be from a bad answer. */
  const asked = ({ coin, at }: { coin: string; at: number }): Want[] => [
    { kind: 'prices', coin },
    { kind: 'rates', coin, day: Math.floor(at / DAY) },
  ];
  if (problem)
    return found(
      fail(
        problem.says,
        { at: iso(problem.at), market: label(problem.coin), expected: problem.expected, found: problem.found },
        asked(problem),
      ),
    );
  if (open) return found(noEvidence(`The funding of ${label(open.coin)} on ${onDay(open.at)}: ${open.says}`, asked(open)));
  return found(
    pass(
      rows === 0
        ? 'No position was open at a full hour, and there is no funding.'
        : (isShown) => {
            const n = events.filter((e) => e.kind === 'funding' && isShown(e.t)).length;
            return `There is funding for every hour a position was open, and for no other, on the size the trades say, and each amount fits the rate and the prices of its day. This file has ${n === 0 ? 'no rows' : n === 1 ? '1 row' : `${n} rows`} of it.`;
          },
    ),
  );
}

interface Point {
  readonly t: number;
  readonly matches: boolean;
  readonly venue: Amount;
  readonly ours: Amount;
}

/**
 * The venue publishes the value of the account at some moments. When nothing but USDC was held, it has no price in it and has to be our
 * balance. `before` is what was there before the first event.
 */
function pointsOf(
  events: readonly Event[],
  { now, before, opening }: { now: Snapshot; before: Balances; opening: ReadonlyMap<string, Amount> },
): Point[] {
  // What is in a vault or in staking is part of that value, and what it was worth at each moment is not known. So from the first of them on,
  // and from an entry we do not understand, the value says nothing.
  const outside = events.find((e) => isTransfer(e) && (e.place !== null || !e.known))?.t ?? Infinity;
  const cash = new Balances();
  cash.addAll([...before.by].map(([token, amount]) => ({ token, amount })));
  const held = new Map([...opening].filter(([key]) => !key.startsWith('coin ')));
  // On a day with one row for all its funding we don't know what had been paid by then.
  const merged = new Set(events.flatMap((e) => (e.kind === 'funding' && e.samples !== null ? [dateOf(e.t)] : [])));
  const points: Point[] = [];
  let next = 0;
  let dust: Amount = ZERO;
  // Before the first trade we have, the balance is not one we know.
  const start = opening.size === 0 && before.by.size === 0 ? (events[0]?.t ?? Infinity) : (events.find(isFill)?.t ?? Infinity);
  for (const point of now.history) {
    for (; next < events.length && sure(events[next]).t <= point.t; next++) {
      const event = sure(events[next]);
      cash.addAll(rawMoves(event));
      dust += dustSlack([event]);
      if (isFill(event) && event.market.kind === 'perp') held.set(event.coin, event.start + sizeChange(event));
    }
    if (point.t < start || point.t >= outside || point.t > now.at || merged.has(dateOf(point.t))) continue;
    if ([...held.values()].some((size) => size !== ZERO)) continue;
    if ([...cash.by].some(([token, amount]) => token !== 'USDC' && amount !== ZERO)) continue;
    // In the same moments it is open which side of the point an event is on.
    if ([events[next - 1], events[next]].some((e) => e !== undefined && Math.abs(e.t - point.t) < 5_000)) continue;
    const ours = cash.get('USDC');
    points.push({ t: point.t, matches: abs(ours - point.value) < LAST_DIGIT + dust, venue: point.value, ours });
  }
  return points;
}

interface Life {
  readonly matches: boolean;
  /** We know how each of these trades is counted. */
  readonly sure: boolean;
  readonly venue: Amount;
  readonly ours: Amount;
}
interface Day {
  readonly date: string;
  readonly at: number;
  readonly outcome: 'match' | 'differs' | 'unknown';
  readonly venue: Amount;
  readonly ours: Amount;
}
/**
 * What the venue counts as traded, each trade in whole cents, cut off.
 *
 * In the whole life: the sum comes with the value history, whose last point is the moment of the answer. On all recorded real accounts it
 * was the sum of the trades up to that point, and of no other. So it is held against exactly those, however old the answer is. Not a second
 * more or less: a trade of these seconds could make up for one that is missing. Should it ever count one otherwise, the next look tells.
 *
 * On each of the last days, taker and maker apart: that decides fees, so some markets weigh more or less in it. The days that are over say so
 * themselves. `together`: the day that is still running has the same trades as the sum of the whole life. Nothing says up to when that day was
 * counted, but should the sum ever be older than the point it comes with, the two would differ.
 */
function compareVolume(
  events: readonly Event[],
  { since, now, ruleOf }: { since: readonly Event[]; now: Snapshot; ruleOf: Question['volumeRule'] },
): { readonly life: Life; readonly days: Day[]; readonly together: 'yes' | 'no' | 'unknown' } {
  const fills = [...events, ...since].filter(isFill);
  const venue = nearest(now.volume.sum);
  let sum = ZERO;
  let ours = ZERO;
  let exact = true;
  const byDay = new Map<string, { taker: Amount; maker: Amount; sure: boolean }>();
  /** The day of the last trade up to the moment of the sum, and what was traded on the day that is running by then. */
  let lastDay = '';
  let [taker, maker]: [Amount, Amount] = [ZERO, ZERO];
  for (const fill of fills) {
    sum += floorCent(notional(fill));
    if (fill.t <= now.volume.at) ours = sum;
    const { part, since: ruleSince } = ruleOf(fill.coin);
    if (fill.market.kind === 'outcome' || (fill.market.kind === 'spot' && ruleSince === null)) exact = false;
    const date = dateOf(fill.t);
    const day = byDay.get(date) ?? sure(byDay.set(date, { taker: ZERO, maker: ZERO, sure: true }).get(date));
    const value = part === 'tenth' ? floorCent(notional(fill) / 10n) : floorCent(notional(fill)) * (part === 'double' ? 2n : 1n);
    if (fill.crossed) day.taker += value;
    else day.maker += value;
    if ((ruleSince ?? Infinity) > Date.parse(date)) day.sure = false;
    if (fill.t > now.volume.at) continue;
    lastDay = date;
    if (date === now.running?.date) [taker, maker] = [day.taker, day.maker];
  }
  const { running } = now;
  // Dates in this form are in the order of the alphabet. A trade on a day after it, and it was counted before that.
  const together =
    running === null || lastDay > running.date
      ? 'no'
      : byDay.get(running.date)?.sure === false
        ? 'unknown'
        : taker === nearest(running.taker) && maker === nearest(running.maker)
          ? 'yes'
          : 'no';
  const days = now.days.map((d): Day => {
    const day = byDay.get(d.date) ?? { taker: ZERO, maker: ZERO, sure: true };
    const same = day.taker === nearest(d.taker) && day.maker === nearest(d.maker);
    return {
      date: d.date,
      at: d.at,
      outcome: same ? 'match' : day.sure ? 'differs' : 'unknown',
      venue: d.taker + d.maker,
      ours: day.taker + day.maker,
    };
  });
  return { life: { matches: ours === venue, sure: exact, venue, ours }, days, together };
}
