/**
 * How somebody trades, one kind after the other. Each kind either finds something that is clearly true for this person or says nothing. Nothing is
 * assumed: what is compared is what the exchange booked. It is told when they ask ("read my trading"); which come first is decided in `choose.ts`.
 */
import { add, ratio, SCALE, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { chartValue } from '../../../shared/chart-value';
import type { MarketId, Side, Time } from '../../plug';
import type { Figure, Finding, Opens } from '../../plug/reading';
import { coinOf } from '../orders/words';
import { bySize, resultOf, type Fact } from './facts';
import { apart, daysIn, middle, steady } from './holds';
import * as say from './words';

/** What was booked in every market, as Activity adds it up: the open trades' costs are in it as well. */
export interface Booked {
  readonly closed: Scaled;
  readonly funding: Scaled;
  /** Above zero is paid. */
  readonly fees: Scaled;
  readonly by: ReadonlyMap<MarketId, Scaled>;
  /** What it cost to move money, which no trade paid: Activity has it among the fees. */
  readonly moving: Scaled;
  /** They bought or sold coins as well. None of the sums holds that. */
  readonly coins: boolean;
}
export interface Past {
  /** By the time they closed, the first one first. */
  readonly facts: readonly Fact[];
  /** Null: a fee was paid in a coin whose price then isn't known, so nobody can add them up. */
  readonly booked: Booked | null;
  /** There were older trades, and the list begins here. Null: these are all. */
  readonly since: Time | null;
}
/**
 * `stake`: what it is about in money, above zero, measured against all that their trades won and lost. `theme`: two of one theme say the same thing
 * twice. `good`: it is good news and nothing else.
 */
export interface Found extends Finding {
  readonly stake: Scaled;
  readonly good: boolean;
  readonly theme: 'costs' | 'coins' | 'side' | 'held' | 'after a loss' | 'size' | 'shape' | 'result' | 'liquidated';
}
export type Kind = (past: Past) => Found | null;

/** Below this many closed trades nothing is said about how somebody trades. */
export const ENOUGH = 20;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const bare = (value: Scaled) => (value < ZERO ? -value : value);
const usd = (name: string, amount: Scaled, market?: MarketId): Figure => ({
  name,
  amount: str(amount),
  in: 'USDC',
  ...(market ? { market } : {}),
});
const many = (name: string, amount: number, unit: Figure['in'] = 'trades'): Figure => ({ name, amount: String(amount), in: unit });
const part = (name: string, amount: Scaled): Figure => ({ name, amount: str(amount), in: 'share' });
const newest = (facts: readonly Fact[]) => [...facts].sort((a, b) => b.to - a.to).map((one) => one.id);
/** At least this share of a whole: "a quarter" is `over(a, b, 4n)`. */
const over = (value: Scaled, whole: Scaled, oneIn: bigint) => bare(value) * oneIn >= bare(whole);
const shares = (facts: readonly Fact[]): number[] => facts.map((one) => one.share);

type Said = Pick<Found, 'id' | 'theme' | 'words' | 'how' | 'figures' | 'good' | 'sure' | 'stake'> & {
  readonly trades: readonly Fact[];
  readonly market?: MarketId;
  readonly opens?: Opens;
  readonly press?: string;
};
export const firstOf = (facts: readonly Fact[]): Time => facts.reduce((first, one) => Math.min(first, one.from), Infinity);
function found({ facts }: Past, { trades, market, opens, press, ...one }: Said): Found {
  const ids = newest(trades);
  return {
    ...one,
    stake: bare(one.stake),
    urgent: false,
    market: market ?? null,
    side: null,
    ask: null,
    trades: ids,
    opens: opens ?? { to: 'activity', trades: ids, from: firstOf(trades), until: trades.reduce((last, x) => Math.max(last, x.to), 0) },
    press: press ?? say.PRESS.trades,
    at: null,
    period: say.sinceWords(firstOf(facts)),
  };
}
/** What everything came to, as Activity adds it up: every sentence that says a total says this one. */
const wholeOf = ({ facts, booked }: Past): Scaled => (booked ? sub(add(booked.closed, booked.funding), booked.fees) : resultOf(facts));
const compared = ({ facts }: Past, group: readonly Fact[]) => say.HOW.compared(group.length, facts.length);
const closed = ({ facts }: Past) => say.HOW.closed(facts.length);

/** One group that lost, clearly worse than the rest, and the rest of the trades. */
interface Split {
  readonly group: readonly Fact[];
  readonly rest: readonly Fact[];
  readonly lost: Scaled;
  readonly other: Scaled;
}
/** `far`: how many standard errors it has to lie under the rest. More groups looked at means it has to be further. */
function loses(facts: readonly Fact[], is: (one: Fact) => boolean, far: number, days = 8): Split | null {
  const [group, rest]: [Fact[], Fact[]] = [[], []];
  for (const one of facts) (is(one) ? group : rest).push(one);
  if (rest.length < 10 || !steady(group, 'lost', ENOUGH, days) || apart(shares(group), shares(rest)) > -far) return null;
  const [lost, other] = [resultOf(group), resultOf(rest)];
  // where the rest lost as well, it has to be most of the loss with less than half of the trades
  if (other < ZERO && (!over(lost, add(lost, other), 2n) || group.length * 2 > facts.length)) return null;
  return { group, rest, lost, other };
}
const worst = (all: readonly (Split | null)[]): number =>
  all.reduce((best, one, at) => (one && (best < 0 || one.lost < all[best]!.lost) ? at : best), -1);

// ---------------------------------------------------------------- what it cost

const costs: Kind = (past) => {
  const { facts, booked } = past;
  if (!booked || facts.length < 5) return null;
  const { closed: made, fees, funding } = booked;
  const took = funding < ZERO ? sub(fees, funding) : fees;
  const left = sub(add(made, funding), fees);
  if (took <= ZERO || !over(took, made > ZERO ? made : left, made > ZERO && left >= ZERO ? 8n : 4n) || (made <= ZERO && left >= ZERO))
    return null;
  return found(past, {
    id: 'costs',
    theme: 'costs',
    words: say.costsWords({ made, fees, funding, left, since: past.since, coins: booked.coins }),
    how: say.bookedHow(booked),
    figures: [usd('Made before costs', made), usd('Fees', -fees), usd('Funding', funding), usd('Left', left)],
    good: false,
    sure: 'counted',
    stake: took,
    trades: facts,
  });
};
const quick: Kind = (past) => {
  for (const minutes of [5, 15]) {
    const group = past.facts.filter((one) => one.to - one.from < minutes * MINUTE);
    const [before, after] = [sumOf(group.map((one) => one.closed)), resultOf(group)];
    if (before <= ZERO || !steady(group, 'lost', 30, 5)) continue;
    return found(past, {
      id: 'quick trades',
      theme: 'costs',
      words: say.quickWords({ minutes, before, after }),
      how: compared(past, group),
      figures: [usd('Before fees', before), usd('After fees', after), many('Trades', group.length)],
      good: false,
      sure: 'counted',
      stake: sub(before, after),
      trades: group,
    });
  }
  return null;
};
const marketPrice: Kind = (past) => {
  const { facts } = past;
  if (facts.length < ENOUGH) return null;
  const of = (which: 'took' | 'waited') => ({
    value: sumOf(facts.map((one) => one[which].value)),
    fees: sumOf(facts.map((one) => one[which].fees)),
  });
  const [took, waited] = [of('took'), of('waited')];
  const all = add(took.value, waited.value);
  // what waiting costs is only known from what this person paid themself, for enough of it
  if (all <= ZERO || !over(took.value, all, 2n) || !over(waited.value, all, 50n)) return null;
  const [share, paid, less] = [ratio(took.value, all)!, ratio(took.fees, took.value)!, ratio(waited.fees, waited.value)!];
  if (paid <= less || paid <= ZERO) return null;
  return found(past, {
    id: 'market price',
    theme: 'costs',
    words: say.marketWords({ part: share, paid, less }),
    how: say.HOW.rates(took.fees),
    figures: [
      part('At the market’s price', share),
      usd('Fees for it', -took.fees),
      part('Paid for it', -paid),
      part('Paid by orders that waited', -less),
    ],
    good: false,
    sure: 'counted',
    stake: sub(took.fees, times(took.value, less)),
    trades: facts.filter((one) => one.took.value > ZERO),
  });
};

// ---------------------------------------------------------------- where it came from

const byCoin = ({ facts, booked }: Past) => {
  if (!booked) return null;
  const rows = [...booked.by].map(([market, sum]) => ({ market, sum, facts: facts.filter((one) => one.market === market) }));
  const traded = rows.filter((one) => one.facts.length > 0).sort((a, b) => (a.sum > b.sum ? -1 : 1));
  const whole = sumOf(rows.map((one) => one.sum));
  return traded.length >= 3 && facts.length >= ENOUGH ? { traded, whole } : null;
};
const carries: Kind = (past) => {
  const all = byCoin(past);
  const top = all?.traded[0];
  if (!all || !top || top.sum <= ZERO || top.facts.length < 5) return null;
  const rest = sub(all.whole, top.sum);
  const best = [...top.facts].sort(bySize).at(-1)!;
  // one lucky trade isn't a coin that carries anything
  if (sub(top.sum, best.result) <= ZERO || !over(top.sum, rest < ZERO ? rest : all.whole, rest < ZERO ? 5n : 2n)) return null;
  const coin = coinOf(top.market);
  return found(past, {
    id: 'coin that carries',
    theme: 'coins',
    words: say.carriesWords({ coin, made: top.sum, rest, whole: all.whole }),
    how: say.bookedHow({ ...past.booked!, moving: ZERO }),
    figures: [usd(coin, top.sum, top.market), usd('Everything else', rest)],
    market: top.market,
    good: rest >= ZERO,
    sure: 'counted',
    stake: top.sum,
    trades: top.facts,
  });
};
const eats: Kind = (past) => {
  const all = byCoin(past);
  const low = all?.traded.at(-1);
  if (!all || !low || low.sum >= ZERO || !steady(low.facts, 'lost', 8, 4)) return null;
  const rest = sub(all.whole, low.sum);
  const lost = sumOf(all.traded.filter((one) => one.sum < ZERO).map((one) => one.sum));
  if (!over(low.sum, lost, 3n) || (rest <= ZERO && !over(low.sum, all.whole, 2n))) return null;
  const coin = coinOf(low.market);
  return found(past, {
    id: 'coin that costs',
    theme: 'coins',
    words: say.eatsWords({ coin, lost: low.sum, rest, whole: all.whole, trades: low.facts.length }),
    how: say.bookedHow({ ...past.booked!, moving: ZERO }),
    figures: [usd(coin, low.sum, low.market), usd('Everything else', rest), many('Trades', low.facts.length)],
    market: low.market,
    good: false,
    sure: 'counted',
    stake: low.sum,
    trades: low.facts,
  });
};
const side: Kind = (past) => {
  const { facts } = past;
  const [long, short] = (['long', 'short'] as const).map((is) => facts.filter((one) => one.side === is)) as [Fact[], Fact[]];
  const made: Side = resultOf(long) > resultOf(short) ? 'long' : 'short';
  const [good, bad] = made === 'long' ? [long, short] : [short, long];
  const [plus, minus] = [resultOf(good), resultOf(bad)];
  if (plus <= ZERO || !steady(bad, 'lost') || !steady(good, 'made') || apart(shares(bad), shares(good)) > -2) return null;
  return found(past, {
    id: 'side',
    theme: 'side',
    words: say.sideWords({ made, plus, minus, since: past.since }),
    how: compared(past, bad),
    figures: [usd(made === 'long' ? 'Longs' : 'Shorts', plus), usd(made === 'long' ? 'Shorts' : 'Longs', minus)],
    good: false,
    sure: 'pattern',
    stake: minus,
    trades: bad,
  });
};

// ---------------------------------------------------------------- how long

const LONG = [
  [15 * MINUTE, '15 minutes'],
  [HOUR, 'an hour'],
  [4 * HOUR, '4 hours'],
  [DAY, 'a day'],
  [3 * DAY, '3 days'],
  [7 * DAY, 'a week'],
] as const;
const longHeld: Kind = (past) => {
  const splits = LONG.flatMap(([than, name]) => [
    { than: name, long: true, split: loses(past.facts, (one) => one.to - one.from > than, 2.6) },
    { than: name, long: false, split: loses(past.facts, (one) => one.to - one.from <= than, 2.6) },
  ]).filter((one) => one.split !== null && one.split.other > ZERO);
  const at = worst(splits.map((one) => one.split));
  const top = splits[at];
  if (!top?.split) return null;
  const { group, lost, other } = top.split;
  return found(past, {
    id: 'long held',
    theme: 'held',
    words: say.heldWords({ than: top.than, long: top.long ? lost : other, short: top.long ? other : lost }),
    how: compared(past, group),
    figures: [usd(top.long ? `Longer than ${top.than}` : `Within ${top.than}`, lost), usd('The others', other)],
    good: false,
    sure: 'pattern',
    stake: lost,
    trades: group,
  });
};
const losersLonger: Kind = (past) => {
  const { facts } = past;
  const lasted = (of: readonly Fact[]) => of.map((one) => one.to - one.from);
  const [won, lost] = [facts.filter((one) => one.result > ZERO), facts.filter((one) => one.result < ZERO)];
  if (won.length < 20 || lost.length < 20) return null;
  const [w, l] = [middle(lasted(won)), middle(lasted(lost))];
  const longer = l > w;
  const [high, low] = longer ? [l, w] : [w, l];
  if (high < low * 1.5 || high < 2 * MINUTE || Math.abs(apart(lasted(lost), lasted(won))) < 3) return null;
  const half = Math.floor(facts.length / 2);
  const same = [facts.slice(0, half), facts.slice(half)].every((of) => {
    const [a, b] = [middle(lasted(of.filter((one) => one.result > ZERO))), middle(lasted(of.filter((one) => one.result < ZERO)))];
    return longer ? b > a * 1.2 : a > b * 1.2;
  });
  if (!same) return null;
  const group = longer ? lost.filter((one) => one.to - one.from >= l) : won.filter((one) => one.to - one.from >= w);
  return found(past, {
    id: 'held',
    theme: 'held',
    words: say.holdWords({ won: w, lost: l }),
    how: say.HOW.middle(facts.length),
    figures: [
      many('A winning trade', w / MINUTE, 'minutes'),
      many('A losing trade', l / MINUTE, 'minutes'),
      usd(longer ? 'Losses held longer than that' : 'Wins held longer than that', resultOf(group)),
    ],
    good: !longer,
    sure: 'pattern',
    stake: resultOf(group),
    trades: group,
  });
};

// ---------------------------------------------------------------- after a loss

const PAUSE = 30;
/** For each trade the one that closed last before it was opened. The facts stand by the time they closed. */
export function before(facts: readonly Fact[]): Map<Fact, Fact> {
  const last = new Map<Fact, Fact>();
  let at = 0;
  for (const [place, one] of [...facts.entries()].sort(([, a], [, b]) => a.from - b.from)) {
    while (at < facts.length && facts[at]!.to <= one.from) at += 1;
    // a trade that closed in the moment it was opened is not the one before itself
    const was = facts[Math.min(at, place) - 1];
    if (was) last.set(one, was);
  }
  return last;
}
const rightAfter: Kind = (past) => {
  const last = before(past.facts);
  const split = loses(
    past.facts,
    (one) => {
      const was = last.get(one);
      return was !== undefined && was.result < ZERO && one.from - was.to <= PAUSE * MINUTE;
    },
    2,
  );
  // somebody who always trades is always right after a loss: then it says nothing about the loss
  if (!split || split.group.length * 2 > past.facts.length) return null;
  const { group, lost, other: rest } = split;
  return found(past, {
    id: 'right after a loss',
    theme: 'after a loss',
    words: say.rightAfterWords({ minutes: PAUSE, trades: group.length, lost, rest }),
    how: compared(past, group),
    figures: [usd('Right after a loss', lost), usd('All the others', rest), many('Trades', group.length)],
    good: false,
    sure: 'pattern',
    stake: lost,
    trades: group,
    opens: { to: 'rule', rule: 'pause', minutes: PAUSE },
    press: say.PRESS.pause(PAUSE),
  });
};
const RECENT = 10;
const largerAfter: Kind = (past) => {
  const last = before(past.facts);
  const order = [...past.facts].sort((a, b) => a.from - b.from);
  const sizes = order.map((one) => chartValue(str(one.peak)));
  const [afterLoss, afterWin]: [{ one: Fact; size: number }[], { one: Fact; size: number }[]] = [[], []];
  order.forEach((one, at) => {
    const was = last.get(one);
    const usual = middle(sizes.slice(Math.max(0, at - RECENT), at));
    if (at < RECENT || !was || one.from - was.to > DAY || usual <= 0 || was.result === ZERO) return;
    (was.result < ZERO ? afterLoss : afterWin).push({ one, size: sizes[at]! / usual });
  });
  if (afterLoss.length < 30 || afterWin.length < 30) return null;
  const of = (all: readonly { size: number }[]) => all.map(({ size }) => size);
  const times = (a: readonly { size: number }[], b: readonly { size: number }[]) => middle(of(a)) / middle(of(b));
  const halves = [0, 1].map((k) =>
    times(
      ...([afterLoss, afterWin].map((all) => all.slice(k ? Math.floor(all.length / 2) : 0, k ? undefined : Math.floor(all.length / 2))) as [
        typeof afterLoss,
        typeof afterWin,
      ]),
    ),
  );
  const more = times(afterLoss, afterWin);
  if (more < 1.25 || halves.some((one) => one < 1.1) || apart(of(afterLoss), of(afterWin)) < 3) return null;
  const group = afterLoss.map(({ one }) => one);
  const share = BigInt(Math.round((more - 1) * 100)) * (SCALE / 100n);
  return found(past, {
    id: 'larger after a loss',
    theme: 'after a loss',
    words: say.largerWords({ more: share, result: resultOf(group) }),
    how: say.HOW.middle(afterLoss.length + afterWin.length),
    figures: [part('Larger than after a win', share), usd('Those trades', resultOf(group)), many('Trades', group.length)],
    good: false,
    sure: 'pattern',
    stake: resultOf(group),
    trades: group,
    opens: { to: 'rule', rule: 'pause', minutes: PAUSE },
    press: say.PRESS.pause(PAUSE),
  });
};
/** The day of the rule: from 00:00 UTC. */
const ruleDay = (at: Time) => Math.floor(at / DAY);
function byDay<K>(facts: readonly Fact[], dayOf: (one: Fact) => K): Map<K, Fact[]> {
  const days = new Map<K, Fact[]>();
  for (const one of facts) {
    const day = dayOf(one);
    const list = days.get(day);
    if (list) list.push(one);
    else days.set(day, [one]);
  }
  return days;
}
/** 1, 2 or 5 and noughts: a limit as somebody would set it, never above the amount. */
function round(amount: Scaled): Scaled {
  let unit = SCALE;
  while (unit * 10n <= amount) unit *= 10n;
  return amount >= unit * 5n ? unit * 5n : amount >= unit * 2n ? unit * 2n : unit;
}
const badDay: Kind = (past) => {
  const days = byDay(past.facts, (one) => ruleDay(one.to));
  const down = [...days.values()]
    .map(resultOf)
    .filter((sum) => sum < ZERO)
    .map((sum) => -sum)
    .sort((a, b) => (a < b ? -1 : 1));
  if (down.length < 8) return null;
  const limit = round(down[Math.floor(down.length / 2)]!);
  // A trade opened after the loss can close on another day. Keep close order within each opening day.
  const opened = byDay(past.facts, (one) => ruleDay(one.from));
  const [group, on]: [Fact[], Set<number>] = [[], new Set()];
  for (const [day, facts] of days) {
    let [sum, since] = [ZERO, Infinity];
    for (const one of facts) {
      sum = add(sum, one.result);
      if (sum <= -limit) {
        since = one.to;
        break;
      }
    }
    for (const one of opened.get(day) ?? [])
      if (one.from >= since) {
        group.push(one);
        on.add(day);
      }
  }
  const later = new Set(group);
  const others = past.facts.filter((one) => !later.has(one));
  const [lost, rest] = [resultOf(group), resultOf(others)];
  if (on.size < 5 || !others.length || !steady(group, 'lost', 15, 5) || apart(shares(group), shares(others)) > -2) return null;
  // somebody who always loses loses after a bad morning as well: each of these has to have lost twice what another trade did
  if (rest < ZERO && lost * BigInt(others.length) > rest * BigInt(group.length) * 2n) return null;
  return found(past, {
    id: 'after a bad start',
    theme: 'after a loss',
    words: say.badDayWords({ limit, lost, days: on.size }),
    how: compared(past, group),
    figures: [
      usd('Down by then', -limit),
      usd('Opened after that', lost),
      usd('All the others', rest),
      many('Days', on.size, 'days'),
      many('Trades', group.length),
    ],
    good: false,
    sure: 'counted',
    stake: lost,
    trades: group,
    opens: { to: 'rule', rule: 'day loss', most: str(limit) },
    press: say.PRESS.dayLoss(limit),
  });
};
const busy: Kind = (past) => {
  const days = byDay(past.facts, (one) => new Date(one.from).toDateString());
  const counts = [...days.values()].map((of) => of.length).sort((a, b) => a - b);
  const more = counts[Math.floor(counts.length * 0.75)] ?? 0;
  const [full, calm] = [[...days.values()].filter((of) => of.length > more), [...days.values()].filter((of) => of.length <= more)];
  const group = full.flat();
  if (more < 3 || full.length < 8 || calm.length < 8 || !steady(group, 'lost')) return null;
  const [lost, rest] = [resultOf(group), resultOf(calm.flat())];
  const results = (of: readonly Fact[][]) => of.map((day) => chartValue(str(resultOf(day))));
  if (rest <= ZERO || apart(results(full), results(calm)) > -2.6 || apart(shares(group), shares(calm.flat())) > -1.6) return null;
  return found(past, {
    id: 'busy days',
    theme: 'after a loss',
    words: say.busyWords({ more, lost, rest, days: full.length }),
    how: compared(past, group),
    figures: [usd('Busy days', lost), usd('The other days', rest), many('Days', full.length, 'days')],
    good: false,
    sure: 'pattern',
    stake: lost,
    trades: group,
    opens: { to: 'rule', rule: 'trades a day', day: more },
    press: say.PRESS.count(more),
  });
};

// ---------------------------------------------------------------- size

const added: Kind = (past) => {
  // a quarter of what it was worth, added while it lost: not the last crumb of an order
  const group = past.facts.filter((one) => one.behind >= 0.25);
  const won = group.filter((one) => one.result > ZERO).length;
  const result = resultOf(group);
  const rest = sub(resultOf(past.facts), result);
  if (!steady(group, 'lost', 12, 6)) return null;
  // somebody who wins often and loses large loses with any trades one picks: these have to be clearly worse than the rest
  const others = past.facts.filter((one) => one.behind < 0.25);
  if (apart(shares(group), shares(others)) > -1.6 || (won * 2 <= group.length && rest <= ZERO)) return null;
  return found(past, {
    id: 'added while behind',
    theme: 'size',
    words: say.addedWords({ trades: group.length, won, result, rest }),
    how: say.HOW.added(group.length, past.facts.length),
    figures: [usd('Those trades', result), usd('The rest', rest), many('Trades', group.length), many('Came back', won)],
    good: false,
    sure: 'counted',
    stake: result,
    trades: group,
  });
};
const largest: Kind = (past) => {
  const { facts } = past;
  if (facts.length < 60) return null;
  const sorted = [...facts].sort((a, b) => (a.peak > b.peak ? -1 : 1));
  const large = new Set(sorted.slice(0, Math.floor(facts.length / 5)));
  const group = facts.filter((one) => large.has(one));
  const [lost, rest] = [resultOf(group), resultOf(facts.filter((one) => !large.has(one)))];
  if (rest <= ZERO || !steady(group, 'lost', 12, 6) || apart(shares(group), shares(sorted.slice(large.size))) > -1.6) return null;
  return found(past, {
    id: 'largest trades',
    theme: 'size',
    words: say.largestWords({ lost, rest }),
    how: compared(past, group),
    figures: [usd('The largest fifth', lost), usd('The smaller ones', rest), many('Trades', group.length)],
    good: false,
    sure: 'pattern',
    stake: lost,
    trades: group,
  });
};

// ---------------------------------------------------------------- what the result is made of

const split = (facts: readonly Fact[]) => {
  const [won, lost] = [facts.filter((one) => one.result > ZERO), facts.filter((one) => one.result < ZERO)];
  return { won, lost, plus: resultOf(won), minus: resultOf(lost), left: resultOf(facts) };
};
const wins: Kind = (past) => {
  const { won, lost, plus, minus, left } = split(past.facts);
  const whole = wholeOf(past);
  if (won.length < 10 || lost.length < 10 || past.facts.length < 30) return null;
  const [win, loss] = [plus / BigInt(won.length), -minus / BigInt(lost.length)];
  const [often, size] = [ratio(BigInt(won.length) * SCALE, BigInt(won.length + lost.length) * SCALE)!, ratio(win, loss)!];
  const needs = ratio(loss, add(win, loss))!;
  // the one shape that hardly anybody knows of themself: how often and how much pull against each other
  const against = left < ZERO || (often * 2n < SCALE && size > SCALE);
  if (!against || left < ZERO !== whole < ZERO || !over(left, minus, 20n) || bare(sub(needs, often)) < SCALE / 33n) return null;
  return found(past, {
    id: 'wins and losses',
    theme: 'shape',
    words: say.winsWords({ won: often, needs, ratio: size, left }),
    how: closed(past),
    figures: [part('Won', often), usd('A win on average', win), usd('A loss on average', -loss), part('Would break even', needs)],
    good: left >= ZERO,
    sure: 'counted',
    stake: left,
    trades: past.facts,
  });
};
const fewLosses: Kind = (past) => {
  const { lost, minus } = split(past.facts);
  const left = wholeOf(past);
  if (lost.length < 15) return null;
  const sorted = [...lost].sort(bySize);
  const most = Math.min(5, Math.max(1, Math.floor(lost.length / 10)));
  let [k, sum] = [0, ZERO];
  while (k < most && sum * 2n >= minus) sum = add(sum, sorted[k++]!.result);
  const without = sub(left, sum);
  const [half, flips] = [sum * 2n < minus, left < ZERO && without > ZERO];
  if (k < 2 || (!half && !flips)) return null;
  const group = sorted.slice(0, k);
  return found(past, {
    id: 'few losses',
    theme: 'result',
    words: say.fewLossesWords({ many: k, lost: sum, others: lost.length - k, left, without }),
    how: closed(past),
    figures: [
      usd('The largest losses', sum),
      usd('All other losses', sub(minus, sum)),
      usd('Everything', left),
      usd('Without them', without),
    ],
    good: false,
    sure: 'counted',
    stake: sum,
    trades: group,
  });
};
const fewWins: Kind = (past) => {
  const { won } = split(past.facts);
  const left = wholeOf(past);
  if (left <= ZERO || past.facts.length < 30) return null;
  const sorted = [...won].sort(bySize).reverse();
  let [k, sum] = [0, ZERO];
  while (k < 3 && k < sorted.length && sub(left, sum) > ZERO) sum = add(sum, sorted[k++]!.result);
  const without = sub(left, sum);
  if (without > ZERO) return null;
  return found(past, {
    id: 'few wins',
    theme: 'result',
    words: say.fewWinsWords({ many: k, won: sum, without }),
    how: closed(past),
    figures: [usd('The largest wins', sum), usd('Everything', left), usd('Without them', without)],
    good: false,
    sure: 'counted',
    stake: sum,
    trades: sorted.slice(0, k),
  });
};
const givenBack: Kind = (past) => {
  const { facts } = past;
  if (facts.length < 30) return null;
  let [sum, top, topAt, fall] = [ZERO, ZERO, -1, { gone: ZERO, top: ZERO, from: -1, to: -1 }];
  facts.forEach((one, at) => {
    sum = add(sum, one.result);
    if (sum > top) [top, topAt] = [sum, at];
    else if (topAt >= 0 && sub(top, sum) > fall.gone) fall = { gone: sub(top, sum), top, from: topAt, to: at };
  });
  const group = facts.slice(fall.from + 1, fall.to + 1);
  // more than all of it can't be gone of it: then the story is the loss, and others tell that
  if (fall.from < 9 || group.length < 5 || !over(fall.gone, fall.top, 3n) || fall.gone > fall.top || daysIn(group) < 2) return null;
  return found(past, {
    id: 'given back',
    theme: 'result',
    words: say.backWords({ top: fall.top, at: facts[fall.from]!.to, gone: fall.gone, by: facts[fall.to]!.to }),
    how: closed(past),
    figures: [usd('Up by then', fall.top), usd('Gone after that', -fall.gone), many('Trades', group.length)],
    good: false,
    sure: 'counted',
    stake: fall.gone,
    trades: group,
  });
};
const liquidations: Kind = (past) => {
  const { lost, minus } = split(past.facts);
  const group = lost.filter((one) => one.ended === 'liquidation');
  const sum = resultOf(group);
  if (!group.length || minus >= ZERO || !over(sum, minus, 20n)) return null;
  const share = ratio(sum, minus)!;
  return found(past, {
    id: 'liquidations',
    theme: 'liquidated',
    words: say.liquidatedWords({ trades: group.length, lost: sum, part: share, since: past.since }),
    how: closed(past),
    figures: [usd('Liquidated', sum), part('Of all you lost', share), many('Trades', group.length)],
    good: false,
    sure: 'counted',
    stake: sum,
    trades: group,
  });
};

/** Rests on what was booked alone, so it holds also where many trades can't be told. */
export const BOOKED_KINDS: readonly Kind[] = [costs];
export const KINDS: readonly Kind[] = [
  costs,
  quick,
  marketPrice,
  carries,
  eats,
  side,
  longHeld,
  losersLonger,
  rightAfter,
  largerAfter,
  badDay,
  busy,
  added,
  largest,
  wins,
  fewLosses,
  fewWins,
  givenBack,
  liquidations,
];
/** What says which one is the most, or how high somebody once stood: an older trade that isn't here could make it wrong. */
const RANKED: ReadonlySet<Kind> = new Set([carries, eats, fewLosses, fewWins, givenBack]);
export const LATER_KINDS: readonly Kind[] = KINDS.filter((one) => !RANKED.has(one));
