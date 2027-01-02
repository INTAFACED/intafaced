/**
 * The months on paper. A month begins at the first hour of the 1st and ends where the next one begins: midnight UTC, the same clock for everybody.
 *
 * What somebody had then is counted back from what they have now, so any later news of the past would change every old month. That is why a month that
 * is over is kept at our service as it was first told (`trade.keptMonths`), and every device reads it from there. A later count of the same moment
 * comes to the same cents, because it takes the prices and the result that were kept with it. What it finds beyond them, such as a fee that nobody had
 * listed yet, is told as a correction in the month that runs, and no month that is over changes.
 */
import type { KeptMonth, KeptMonths, MonthsOpening } from '@intafaced/contracts/trade-kept-months-procedures';
import { add, dec, ratio, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import { CENT, centsNear } from '../../base/cents.ts';
import { dayDate, utcDay } from '../../../shared/time';
import { everywhere } from '../../base/locale';
import type { Dec, Time } from '../../plug';
import type { Statement } from '../../plug/money';
import type { Unseen } from './coins';
import { changeOf, isDollar, type Moment, type Past } from './past';

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MINUTE = 60_000;
/** Until then a list can still bring something that happened before midnight, so the month still runs. */
const CLOSES_AFTER = 10 * MINUTE;
/** So long the price of midnight itself can still come. After that the month ends with the last moment that is known. */
const WAITS_FOR_MIDNIGHT = 120 * MINUTE;

const nextOf = (begins: Time): Time => Date.UTC(new Date(begins).getUTCFullYear(), new Date(begins).getUTCMonth() + 1);
const monthOf = (at: Time): Time => Date.UTC(new Date(at).getUTCFullYear(), new Date(at).getUTCMonth());
const beginOf = (id: string): Time => Date.parse(`${id}-01T00:00:00.000Z`);
const called = (at: Time): string => NAMES[new Date(at).getUTCMonth()]!;
const titled = (begins: Time): string => `${called(begins)} ${new Date(begins).getUTCFullYear()}`;

const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees'] as const;
/**
 * The lines that are made of prices: the first of these in which something happened takes the cents that rounding every other one leaves over. Money
 * that was paid, came in or went out is never bent for it. Where no price has a part in it, they are told as what they are (`rounding`).
 */
const PRICED = ['coins', 'trading'] as const;
/** More than the rounding of all the lines can come to. */
const MOST_ROUNDING = dec('0.04')!;
const ONE = dec('1')!;
type Lines = Readonly<Record<(typeof LINES)[number], Scaled>>;

/** What happened between two moments, in whole cents that come from `start` to the end in cents. */
function countedIn(
  a: Moment,
  b: Moment,
  from: { readonly start: Scaled; readonly corrected: Scaled },
): Lines & { readonly end: Scaled; readonly rounding: Scaled } {
  const { deposits, withdrawals, apart = '0', trading, coins: rest, funding, fees } = changeOf(a, b);
  const savings = sub(a.savings ?? ZERO, b.savings ?? ZERO);
  const exact = {
    in: deposits,
    out: withdrawals,
    apart,
    trading,
    coins: str(sub(dec(rest)!, savings)),
    savings: str(savings),
    funding,
    fees,
  };
  const all = Object.fromEntries(LINES.map((line) => [line, centsNear(dec(exact[line])!)])) as Record<(typeof LINES)[number], Scaled>;
  const end = centsNear(b.worth);
  const over = sub(end, sumOf([from.start, from.corrected, ...LINES.map((line) => all[line])]));
  const takes = PRICED.find((line) => dec(exact[line]) !== ZERO);
  if (takes === undefined) return { ...all, end, rounding: over };
  all[takes] = add(all[takes], over);
  return { ...all, end, rounding: ZERO };
}

/** What stands in our service, as the screens read it. It has no line for the rounding, which lies with the coins there: whoever had no coin had only that. */
function told({ id, note, from, to, apart, savings = '0', corrected, coins, made: _m, prices, unseen: _u, ...sums }: KeptMonth): Statement {
  const cents = dec(coins)!;
  const rounded = cents !== ZERO && prices.length === 0 && cents <= MOST_ROUNDING && -cents <= MOST_ROUNDING;
  return {
    ...sums,
    coins: rounded ? '0' : coins,
    ...(rounded ? { rounding: coins } : {}),
    id,
    name: titled(beginOf(id)),
    from: Date.parse(from),
    to: Date.parse(to),
    running: false,
    ...(apart === '0' ? {} : { apart }),
    ...(savings === '0' ? {} : { savings }),
    ...(corrected === '0' ? {} : { corrected }),
    ...(note === null ? {} : { note }),
  };
}

export { pinsOf, pinnedIn } from './months-shared';

export interface Months {
  /** The newest first. */
  readonly statements: readonly Statement[];
  /** What is over and isn't kept yet. Null: everything that is over is. */
  readonly next: { readonly opening: MonthsOpening; readonly months: readonly KeptMonth[] } | null;
  /** What was found only later of the time before the month that runs. */
  readonly corrected: Dec;
}
const NOTHING: Months = { statements: [], next: null, corrected: '0' };
/** The months that are kept, while nobody can say what came of the one that runs. */
export function keptAlone({ months }: KeptMonths, why: string): Months {
  const [newest, ...older] = months.map(told).reverse();
  if (!newest) return NOTHING;
  const words = `Activity since ${everywhere(newest.to)} is unknown right now. ${why}`;
  return { statements: [{ ...newest, note: newest.note ? `${newest.note} ${words}` : words }, ...older], next: null, corrected: '0' };
}

const NONE_KEPT: KeptMonths = { opening: null, months: [] };
const MISSING = 'Some prices of that time are missing.';
/** What one of them counts as at a moment. Where nobody knows its price then, it is the one of now. */
function priceOf({ costs, moments }: Past, { asset, many, value }: Unseen, at: Time): Scaled {
  if (isDollar(asset)) return ONE;
  const then = at === moments.at(-1)?.t ? null : costs?.price(asset, at);
  return then ?? ratio(value, many) ?? ZERO;
}
const withUnseen = (all: NonNullable<Moment['unseen']>): Pick<KeptMonth, 'unseen'> =>
  all.length === 0 ? {} : { unseen: all.map(({ asset, amount, price }) => ({ asset, amount: str(amount), price: str(price) })) };

/** What came after a moment that is kept. `told`: what it was counted as in that moment, where it hadn't come yet. */
interface Since {
  readonly told: Scaled;
  /** What it is worth at the end of the month in which it came. */
  readonly worth: (at: Time) => Scaled;
}
/**
 * Something lies there that no list saw come, and the count from now back takes it for something that always did. The kept figure knows better: what the
 * moment would have to hold more than it held then hadn't come yet. So it came since, and is no correction of a month that is over: a wallet that got
 * 100 ETH at 23:27 told "Correction +$159,902.50" for the time before the 1st (the beta, 1 Jan 2027, #22593).
 * What the kept figure counted already is no news. An old one doesn't say how much that was, and then a small difference is one of price.
 * `more` is in whole cents, as the kept figure is, so up to a cent between the two is its rounding and neither a correction nor coins that are missing.
 */
function cameSince(past: Past, a: Moment, more: Scaled, counted: KeptMonth['unseen']): Since | null {
  const fresh = (past.unlisted ?? []).flatMap((one) => {
    const before = dec(counted?.find(({ asset }) => asset === one.asset)?.amount ?? '0')!;
    const many = sub(one.many, before);
    return many > ZERO ? [{ one, many }] : [];
  });
  const worth = (at: Time, price: (one: Unseen) => Scaled = (one) => priceOf(past, one, at)): Scaled =>
    sumOf(fresh.map(({ one, many }) => times(many, price(one))));
  const told = worth(a.t, (one) => a.unseen?.find(({ asset }) => asset === one.asset)?.price ?? priceOf(past, one, a.t));
  if (more <= ZERO || told <= ZERO || (counted === undefined && more * 2n < told)) return null;
  if (more + CENT < told) return { told: more, worth: (at) => (worth(at) * more) / told };
  return { told: more - told > CENT ? told : more, worth };
}
/** What a moment is counted with again later. */
const countedWith = (past: Past, { t, made = ZERO, unseen = [] }: Moment): Pick<KeptMonth, 'made' | 'prices' | 'unseen'> => ({
  made: str(made),
  ...withUnseen([
    ...unseen,
    ...(past.unlisted ?? []).flatMap((one) =>
      unseen.some(({ asset }) => asset === one.asset) ? [] : [{ asset: one.asset, amount: one.many, price: priceOf(past, one, t) }],
    ),
  ]),
  prices: (past.costs?.coins ?? []).flatMap((asset) => {
    const price = past.costs!.price(asset, t);
    return price === null ? [] : [{ asset, price: str(price) }];
  }),
});

interface Edge {
  readonly of: Time;
  readonly is: Time;
}
/** From when a figure is, where the value at the first hour isn't known. */
function unknownEdges(begins: Edge | null, ends: Edge | null): readonly string[] {
  const unknown = [begins, ends].flatMap((one) => (one ? [called(one.of)] : [])).join(' and of ');
  if (unknown === '') return [];
  const goes = [begins ? `begins with ${everywhere(begins.is)}` : '', ends ? `ends with ${everywhere(ends.is)}` : '']
    .filter(Boolean)
    .join(' and ');
  return [`Your balance at the first hour of ${unknown} is unknown, so it ${goes}.`];
}
/**
 * What a month says of the network fees in it that nobody can say. They are missing in its lines, so what lay there when it began is counted too low by
 * them, and the kept sum it begins with isn't: the correction takes them up.
 */
function unsaidFees(at: readonly Time[], from: Time, corrected: Scaled): readonly string[] {
  if (at.length === 0) return [];
  const one = at.length === 1;
  const days = [...new Set([...at].sort((a, b) => a - b).map((time) => dayDate(time, 'UTC')))];
  const when = days.length > 2 ? `between ${days[0]} and ${days.at(-1)}` : `of ${days.join(' and ')}`;
  const said = one ? `Fees exclude one unknown network fee ${when}.` : `Fees exclude ${at.length} unknown network fees ${when}.`;
  if (corrected === ZERO) return [said];
  return [
    `${said} The correction includes ${one ? 'it' : 'them'} and everything else from before ${everywhere(from)} that was found later.`,
  ];
}
const ESTIMATED = {
  in: 'Came in is an estimate until today’s prices are final.',
  out: 'Went out is an estimate until today’s prices are final.',
  both: 'Came in and Went out are estimates until today’s prices are final.',
} as const;
/** Which of its two lines a month still counts at a price that moves. */
function estimates(all: Past['estimated'], from: Time, to: Time): readonly string[] {
  const ways = new Set((all ?? []).flatMap(({ at, way }) => (at > from && at <= to ? [way] : [])));
  const [way] = ways;
  return way === undefined ? [] : [ESTIMATED[ways.size > 1 ? 'both' : way]];
}
/** What they had made from the beginning until a moment. */
export interface Grown {
  readonly at: Time;
  readonly made: Scaled;
}
const madeAt = (t: Time, edges: readonly Grown[]): Scaled => {
  const [day, far] = [Date.parse(utcDay(t)), (one: Grown) => Math.abs(one.at - t)];
  const near = edges.find(({ at }) => at === day) ?? edges.reduce<Grown | null>((a, b) => (a && far(a) <= far(b) ? a : b), null);
  return near?.made ?? ZERO;
};
/**
 * `edges`: the first hours of months, and of the day on which the first one began. Where nobody knows what lay there at midnight a month ends with an
 * earlier moment, by up to some days. It takes what savings had made by the midnight nearest to it, or the whole month of it would stand in the next one.
 */
export function withSavings(past: Past, now: Scaled, edges: readonly Grown[]): Past {
  const moments = past.moments.map((one, i) => {
    const since = sub(now, madeAt(one.t, edges));
    return i === past.moments.length - 1 || since === ZERO ? one : { ...one, worth: sub(one.worth, since), savings: since };
  });
  return { ...past, moments };
}

/** The first hours at which a month can begin: of the day on which the first one began, and of every 1st since. The newest first. */
export function edgesSince(opening: Time, now: Time): readonly Time[] {
  const all = new Set([Date.parse(utcDay(opening))]);
  const first = new Date(opening);
  for (let month = first.getUTCMonth() + 1; ; month++) {
    const begins = Date.UTC(first.getUTCFullYear(), month);
    if (begins > now) return [...all].reverse();
    all.add(begins);
  }
}

export function monthsOf(past: Past, kept: KeptMonths): Months {
  const { moments, stopped, note, partial } = past;
  const [first, now] = [moments[0], moments.at(-1)];
  // while only this moment is known, nobody can say with what a month began
  if (!first || !now || (first === now && kept.opening === null)) return NOTHING;
  const last = kept.months.at(-1);
  const opening = kept.opening ?? { at: new Date(first.t).toISOString(), value: str(centsNear(first.worth)), ...countedWith(past, first) };
  const from = last ? { at: last.to, value: last.end } : opening;
  const at = Date.parse(from.at);
  let a = moments.find((one) => one.t === at);
  if (!a) {
    // No month was told with that beginning yet, and it can't be counted any more: this one begins where everything is known. The first stays kept.
    if (!last && stopped !== null && !partial && !past.unpriced) return { ...monthsOf(past, NONE_KEPT), next: null };
    return keptAlone(kept, stopped ?? MISSING);
  }

  let start = dec(from.value)!;
  let corrected = sub(centsNear(a.worth), start);
  // a place that is silent took its money of that time along, and that is no correction
  if (partial && corrected !== ZERO) return keptAlone(kept, note ?? MISSING);
  let since = corrected === ZERO ? null : cameSince(past, a, corrected, (last ?? opening).unseen);
  if (since) corrected = sub(centsNear(sub(a.worth, since.told)), start);
  const late = str(corrected);
  const [found, over]: [Statement[], KeptMonth[]] = [[], []];
  // Moments run from oldest to newest, so each month picks up where the last one closed.
  let cursor = 0;
  for (let begins = last ? nextOf(beginOf(last.id)) : monthOf(a.t); begins <= now.t; begins = nextOf(begins)) {
    const ends = nextOf(begins);
    while (cursor + 1 < moments.length && moments[cursor + 1]!.t <= ends) cursor++;
    const closing: Moment = moments[cursor]!;
    const running = now.t < ends + (closing.t === ends ? CLOSES_AFTER : WAITS_FOR_MIDNIGHT);
    const b: Moment = running ? now : closing;
    // nothing was recorded in that month, so it stands in the next one
    if (b.t <= a.t) {
      if (running) break;
      continue;
    }
    const begun: Moment = since ? { ...a, worth: sub(a.worth, since.told), deposits: add(a.deposits, since.worth(b.t)) } : a;
    const { end, rounding, ...lines } = countedIn(begun, b, { start, corrected });
    const opens = a.t === Date.parse(opening.at);
    const unsaid = (past.feesUnsaid ?? []).filter((one) => one > a!.t && one <= b.t);
    const words = [
      ...estimates(past.estimated, a.t, b.t),
      ...unsaidFees(unsaid, a.t, corrected),
      ...(corrected === ZERO || unsaid.length > 0
        ? []
        : [`The correction is for the time before ${everywhere(a.t)} and was found later. Closed months stay as shown.`]),
      ...(since ? ['Came in includes funds with an unknown date, at their latest price.'] : []),
      ...(opens && stopped !== null ? [stopped] : []),
      ...unknownEdges(opens || a.t === begins ? null : { of: begins, is: a.t }, running || b.t === ends ? null : { of: ends, is: b.t }),
      ...(note === null ? [] : [note]),
    ].join(' ');
    const one: KeptMonth = {
      id: utcDay(begins).slice(0, 7),
      from: new Date(a.t).toISOString(),
      to: new Date(b.t).toISOString(),
      start: str(start),
      in: str(lines.in),
      out: str(lines.out),
      apart: str(lines.apart),
      trading: str(lines.trading),
      coins: str(add(lines.coins, rounding)),
      ...(lines.savings === ZERO ? {} : { savings: str(lines.savings) }),
      funding: str(lines.funding),
      fees: str(lines.fees),
      corrected: str(corrected),
      end: str(end),
      ...(running ? { made: '0', prices: [] } : countedWith(past, b)),
      note: words === '' ? null : words.slice(0, 600),
    };
    // The month that runs is counted with no prices yet, so it says itself which of the two it is.
    const line = rounding === ZERO ? { coins: one.coins, rounding: undefined } : { coins: '0', rounding: str(rounding) };
    found.push({ ...told(one), ...(running ? line : {}), running });
    if (running) break;
    over.push(one);
    [a, start, corrected, since] = [b, end, ZERO, null];
  }
  return {
    statements: [...kept.months.map(told), ...found].reverse(),
    next: kept.opening === null || over.length > 0 ? { opening, months: over } : null,
    corrected: late,
  };
}
