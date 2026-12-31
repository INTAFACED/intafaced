/** What the room says. Bad news is said in the same words, and stands in the same size, as good news. */
import { abs, add, cmp, isZero, neg, round, sign, sub } from '../../base/dec.ts';
import { asNamed } from '../../base/as-named.ts';
import { money } from '../../base/format.ts';
import { dayIn, monthShort, numberFormatter, yearOf } from '../../base/shared.ts';
import { centsTo } from '../../base/total.ts';
import type { Dec, Time } from '../../plug.ts';
import type {
  LabCheck,
  LabIdea,
  LabKept,
  LabNumber,
  LabOffer,
  LabRates,
  LabResult,
  LabRow,
  LabStep,
  LabTest,
  LabTrade,
  LabVerdict,
} from '../../plug/lab.ts';

const inCents = (of: Dec): Dec => round(of, 2, 'half-up');
const withDollar = (said: string): string => (/^[+−-]/.test(said) ? `${said[0]}$${said.slice(1)}` : `$${said}`);
/** Whole dollars from ten on, cents below: "$214", "$3.20". */
export const dollars = (of: Dec, plus = false): string =>
  withDollar(money(of, { places: cmp(abs(of), '10') < 0 && !isZero(of) ? 2 : 0, plus }));
export const exact = (of: Dec, plus = true): string => withDollar(money(of, { plus }));
/** The service says its shares in percent already: "-21.4" is "−21.4%". */
export const pct = (of: Dec, places = 1, plus = true): string => `${money(of, { places, plus })}%`;
/** The colour of an amount goes with the figure that is written: what reads "$0.00" has none. */
export const toneOf = (of: Dec): '' | 'up' | 'down' => {
  const s = sign(round(of, 2, 'half-up'));
  return s > 0 ? 'up' : s < 0 ? 'down' : '';
};
/** The lab counts whole days as they are in UTC, so they have one name for everybody, wherever they are. */
export const shortDay = (at: Time): string => `${Number(dayIn(at, 'UTC').slice(8))} ${monthShort(at, 'UTC')}`;
export const day = (at: Time): string => `${shortDay(at)} ${yearOf(at, 'UTC')}`;
/** The last day that counts: a period ends where the next day begins. */
export const lastDay = (until: Time): string => day(until - 1);
/** "5 Jun to 29 Dec 2026", and both years when there are two. */
export const daysWords = (from: Time, until: Time): string =>
  `${yearOf(from, 'UTC') === yearOf(until - 1, 'UTC') ? shortDay(from) : day(from)} to ${lastDay(until)}`;
/** How one of the days from `first` to `last` is written: with its year where they lie in two. */
export const dayAmong = (first: Time, last: Time): ((at: Time) => string) =>
  yearOf(first, 'UTC') === yearOf(last, 'UTC') ? shortDay : day;

/**
 * How the amounts of one answer are written: what it made, what costs took and what is left. In whole dollars as long as those come to each other for
 * somebody who adds them up, otherwise all three in the cents of the cost table, which always do.
 */
function amountsIn(r: Pick<LabResult, 'net' | 'gross'>): (of: Dec) => string {
  const [made, left, took] = [inCents(r.gross), inCents(r.net), costsOf(r)] as const,
    whole = (of: Dec): Dec => round(of, 0, 'half-up'),
    small = [made, left, took].some((x) => !isZero(x) && cmp(abs(x), '10') < 0),
    places = !small && cmp(sub(whole(made), whole(left)), whole(took)) === 0 ? 0 : 2;
  return (of) => withDollar(money(abs(inCents(of)), { places }));
}
/** What the lab holds against a gain, in the words its headline begins with: whoever reads only the first words has read the doubt. */
const DOUBT: Readonly<Record<Exclude<LabVerdict, 'nothing_against_it'>, string>> = {
  broken: 'This can’t be trusted',
  lost_money: 'The lab says it lost money',
  too_little: 'Too few trades to tell',
  maybe_luck: 'It may be plain luck',
  fragile: 'It falls apart easily',
  failed_held_back: 'It failed its final check',
  not_known: 'Nobody can say yet',
};
/**
 * The answer in three pieces, so that the figure in it can be lit: "After costs this would have", "lost $214", "of $1,000." A gain the lab isn't sure of
 * begins with the doubt: "Too few trades to tell: it would have", "made $132", "on $1,000 after costs."
 */
export function answerOf(r: Pick<LabResult, 'net' | 'gross' | 'start' | 'trades' | 'trust'>): readonly [string, string, string] {
  if (r.trades === 0) return ['This idea', 'never traded', 'on any of these days.'];
  const s = sign(round(r.net, 2, 'half-up')),
    costs = !isReal(r) ? 'without real costs' : checkOf(r, 'funding') ? 'after the costs we know' : 'after costs',
    made = `${s < 0 ? 'lost' : 'made'} ${s === 0 ? 'nothing' : amountsIn(r)(r.net)}`,
    of = `${s < 0 ? 'of' : 'on'} ${asNamed(r.start)}`,
    verdict = r.trust?.verdict ?? 'not_known';
  if (s <= 0 || isSure(r)) return [`${costs[0]!.toUpperCase()}${costs.slice(1)} this would have`, made, `${of}.`];
  const doubt = isOnlyUnseen(r)
    ? 'It has no final check'
    : verdict !== 'nothing_against_it'
      ? DOUBT[verdict]
      : isReal(r)
        ? 'A cost is missing'
        : 'Its costs were too low';
  return [`${doubt}: it would have`, made, `${of} ${costs}.`];
}
/** False: a cost was given lower than anybody pays. Such a result has no colour and no praise, only the reason why it is worth nothing. */
export const isReal = (r: Pick<LabResult, 'trust'>): boolean => r.trust?.realCosts !== false;
export const UNREAL = 'It was given lower costs than anybody really pays. A real account would have done worse than this.';
const checkOf = (r: Pick<LabResult, 'trust'>, name: string): LabCheck | null => r.trust?.checks.find((one) => one.name === name) ?? null;
/** What is open about a result. Lengths in pasted code are never known, and decide nothing. */
const openIn = (r: Pick<LabResult, 'trust'>): readonly LabCheck[] =>
  r.trust?.checks.filter((one) => one.state === 'not_known' && one.name !== 'small_changes') ?? [];
/** Nothing is open about it but that no days are left on which it could be checked once more. */
const isOnlyUnseen = (r: Pick<LabResult, 'trust'>): boolean =>
  r.trust?.verdict === 'not_known' && openIn(r).length > 0 && openIn(r).every((one) => one.name === 'unseen_days');
/**
 * That no final check is left for this idea, or never was one, in the lab's own words. Null: it has one, or used it. Where the verdict is about exactly
 * that, `openWords` says it already.
 */
export const uncheckedWords = (r: Pick<LabResult, 'trust'>): string | null => (r.trust?.verdict === 'not_known' ? null : unseenWords(r));
export const unseenWords = (r: Pick<LabResult, 'trust'>): string | null => checkOf(r, 'unseen_days')?.says ?? null;
const OPEN: ReadonlySet<LabVerdict | null | undefined> = new Set<LabVerdict>(['too_little', 'not_known']);
/** The lab can't say what such a result is worth: too few trades, something that couldn't be checked, or a cost that nobody knows. */
const isOpen = (r: Pick<LabResult, 'trust'>): boolean => OPEN.has(r.trust?.verdict) || checkOf(r, 'funding') !== null;
/** Every cost is in it as a real account pays it, so the amount itself is right. */
const isCounted = (r: Pick<LabResult, 'trust'>): boolean => isReal(r) && checkOf(r, 'funding') === null;
const isSure = (r: Pick<LabResult, 'trust'>): boolean => isCounted(r) && r.trust?.verdict === 'nothing_against_it';
/** Green is for a gain the lab holds nothing against, and for no other. A loss is red as soon as its costs are right. The amount itself always stays. */
export const toneIn = (r: Pick<LabResult, 'trust'>, of: Dec): '' | 'up' | 'down' => {
  const tone = toneOf(of);
  return (tone === 'up' ? isSure(r) : isCounted(r)) ? tone : '';
};
export const resultTone = (r: Pick<LabResult, 'trust' | 'net' | 'trades'>): '' | 'up' | 'down' => (r.trades ? toneIn(r, r.net) : '');
/** The same for one line of a list, which carries nothing but its verdict. */
export const lineTone = (of: Dec, verdict: LabVerdict | null): '' | 'up' | 'down' => {
  const tone = toneOf(of);
  return tone === 'up' && verdict !== 'nothing_against_it' ? '' : tone;
};
/** Why nobody can say what it is worth. It stands right under the answer, before anything else is said about it. */
export function openWords(r: Pick<LabResult, 'trust' | 'trades' | 'net'>): string | null {
  if (!r.trust || r.trades === 0 || !isOpen(r)) return null;
  const { verdict } = r.trust,
    left = openIn(r).map((one) => one.says);
  if (verdict === 'too_little') return [fewWords(r), checkOf(r, 'funding')?.says].filter(Boolean).join(' ');
  return verdict === 'not_known' ? left.join(' ') || 'Nobody can say yet what this is worth.' : checkOf(r, 'funding')!.says;
}
const fewWords = (r: Pick<LabResult, 'trades' | 'net'>): string =>
  `Only ${countOf(r.trades, 'trade')}: too few to tell ${sign(r.net) > 0 ? 'skill from' : 'a bad idea from bad'} luck.`;
/** A trade that was closed because its money was used up. In the lab's list it is a stop, and here it is never called theirs. */
export function brokeWords(r: Pick<LabResult, 'trust' | 'list'>): string | null {
  const check = checkOf(r, 'money_ran_out'),
    one = r.list.find((x) => x.ended === 'broke');
  if (!check) return null;
  return one
    ? `On ${day(one.outAt)} holding had cost so much that hardly any money was left behind the trade. An exchange closes it then, so the test did too.`
    : check.says;
}
/**
 * Trades the idea asked for and didn't get. One lost trade can leave too little money for the next, and then the answer is about that one trade and not
 * about the idea: so it stands beside the answer, as soon as it is one in ten.
 */
export function missedWords({ skipped, trades, list }: Pick<LabResult, 'skipped' | 'trades' | 'list'>): string | null {
  const { count: n, why } = skipped;
  if (!n || n * 10 < trades) return null;
  const more = trades ? `${countOf(n, 'more trade')} never happened` : `${countOf(n, 'trade')} never happened`;
  if (why?.startsWith('not enough money'))
    return trades
      ? `After ${day(list.at(-1)!.outAt)} it no longer had enough money for the size you gave each trade, so ${more}.`
      : `The money isn’t enough for the size you gave each trade, so ${more}.`;
  return why ? `${more}: ${why}.` : `${more}.`;
}
/** All costs together, in the cents between "Before any cost" and "What is left" as those two are written. */
export const costsOf = (r: Pick<LabResult, 'net' | 'gross'>): Dec => sub(inCents(r.gross), inCents(r.net));
/** An idea keeps its words on another coin, so where they don't name the coin it was tested on, that stands beside them: "Buy BTC …" on ETH. */
export const onCoin = (words: string, coin: string): string => (coinIn(words, [coin]) === coin ? '' : ` on ${coin}`);
/** What doing nothing would have done: every answer is measured against it. */
export function heldWords(held: Dec, name: string, /** The question before it says "holding" already. */ asked = false): string {
  const s = sign(round(held, 2, 'half-up'));
  return `${asked ? `${name} alone` : `Just holding ${name}`} would have ${s === 0 ? 'made nothing' : `${s < 0 ? 'lost' : 'made'} ${dollars(abs(held))}`}.`;
}
/** Where the result came from: the idea, or its costs. */
export function whyWords(r: Pick<LabResult, 'net' | 'gross' | 'trades'>): string | null {
  if (r.trades === 0) return null;
  const before = sign(round(r.gross, 2, 'half-up')),
    took = costsOf(r),
    said = amountsIn(r),
    cost = said(took);
  if (sign(took) < 0)
    return `Before costs it ${before < 0 ? 'lost' : 'made'} ${said(r.gross)}, and funding paid it more than it was charged.`;
  if (before > 0 && sign(r.net) < 0) return `The idea itself made ${said(r.gross)}. Costs took ${cost}.`;
  if (before > 0) return `Costs took ${cost} of the ${said(r.gross)} it made.`;
  if (before === 0) return `The idea itself made nothing, and costs took ${cost}.`;
  return `It lost ${said(r.gross)} before any cost, and costs took another ${cost}.`;
}
/** Nobody begins on the first day of a test. So this says what the same idea did for whoever came later, and how often it helped or hurt them. */
export function startWords(r: Pick<LabResult, 'starts' | 'start' | 'end' | 'skipped'>, test: Pick<LabTest, 'from' | 'until'>): string {
  const s = r.starts;
  if (s === 'old') return 'This test was made before the lab looked at that. Test it again to see.';
  if (!s) {
    const days = Math.floor((test.until - test.from) / 86_400_000);
    if (days < 60) return `Nobody can tell from only ${countOf(days, 'day')}.`;
    return `That can’t be told, because ${r.skipped.count ? 'some of its trades never happened' : 'its money ran out'}.`;
  }
  const none = s.all - s.up - s.down,
    // Days beside each other share nearly all their trades, so a hundred of them say far less than they seem to.
    apart = Math.floor((s.all - 1 + s.days) / s.days),
    overlap = apart < 12 ? ` They overlap: together they are only ${apart} separate months.` : '',
    after = [
      `${s.up === s.all ? 'all' : s.up ? figure(s.up) : 'none'} had made money ${s.days} days after`,
      s.down ? `${s.down === s.all ? 'all' : figure(s.down)} had lost` : null,
      none ? `${figure(none)} had done neither` : null,
    ],
    worst = s.worst ? ` The worst, ${day(s.worst.day)}, had lost ${pct(abs(s.worst.percent), 1, false)}.` : '',
    [later, ended] = [dollars(inCents(s.endLater)), dollars(inCents(r.end))],
    // Two results that are written the same are never set against each other.
    ends = later === ended ? `would also have ended at ${ended}` : `would have ended at ${later}, not ${ended}`;
  return `Begun ${s.days} days later, the same ${asNamed(r.start)} ${ends}. Of ${figure(s.all)} days to begin on, ${after.filter(Boolean).join(', ')}.${worst}${overlap}`;
}
/** The worst of it: one day, and the longest way back. */
export function worstWords(r: Pick<LabResult, 'hurts' | 'fallPercent'>): string {
  const h = r.hurts,
    fell = isZero(r.fallPercent)
      ? 'It never stood below an earlier high.'
      : // Not in dollars beside it: with money that grew, the most dollars and the largest share can be two falls.
        `From its highest point it fell ${pct(abs(r.fallPercent), 1, false)}${
          h?.underMs
            ? h.stillUnder
              ? `, and it hasn’t come back for ${heldFor(h.underMs)}`
              : `. The longest way back took ${heldFor(h.underMs)}`
            : ''
        }.`;
  if (!h?.day) return fell;
  return h.day === 'none'
    ? `No day ever took it below what that day began with. ${fell}`
    : `On ${day(h.day.at)} it was down ${dollars(h.day.usd)}, or ${pct(h.day.percent, 1, false)}, in one day. ${fell}`;
}
/** Whether it works on days it wasn't made on. Null: that stands elsewhere on the page, or there is nothing to say about it. */
export function newDaysWords(
  r: Pick<LabResult, 'trust' | 'net'>,
  kept: Pick<LabKept, 'state' | 'from' | 'until'> | null,
  final: Pick<LabRow, 'netPercent'> | null,
): string | null {
  if (kept?.state === 'closed')
    return `${sign(r.net) > 0 && isReal(r) ? 'Nobody knows yet.' : 'Not looked at.'} ${daysWords(kept.from, kept.until)} ${
      sign(r.net) > 0 && isReal(r)
        ? 'are kept back, and one final check shows it.'
        : 'are kept back. Save them for a version that makes money.'
    }`;
  if (kept?.state === 'opened') {
    const made = final?.netPercent;
    return `The final check on ${daysWords(kept.from, kept.until)} is used${
      made
        ? `: it ${isZero(round(made, 1, 'half-up')) ? 'made nothing' : `${sign(made) < 0 ? 'lost' : 'made'} ${pct(abs(made), 1, false)}`}`
        : ''
    }.`;
  }
  return uncheckedWords(r);
}
/** What somebody who trusts no test asks of one, in the order they ask it. */
export function askedOf(
  test: Pick<LabTest, 'from' | 'until' | 'kind'>,
  r: LabResult,
  name: string,
  kept: Pick<LabKept, 'state' | 'from' | 'until'> | null,
  final: Pick<LabRow, 'netPercent'> | null,
): readonly (readonly [asks: string, says: string])[] {
  const held = ['Just holding?', [heldWords(r.held, name, true), whyWords(r)].filter(Boolean).join(' ')] as const;
  if (r.trades === 0) return [held];
  const // Why it can't be told stands above already where a cost is missing too.
    luck = [r.trust?.verdict === 'too_little' && openWords(r) !== fewWords(r) ? null : luckWords(r), restWords(r)]
      .filter(Boolean)
      .join(' '),
    fresh = test.kind === 'final' ? null : newDaysWords(r, kept, final);
  return [
    ...(luck ? [['Only luck?', luck] as const] : []),
    held,
    ['Another start?', startWords(r, test)],
    ['The worst day?', worstWords(r)],
    ...(fresh ? [['On new days?', fresh] as const] : []),
  ];
}
/** The whole answer as somebody says it to a friend. */
export function toldWords(t: LabTest, r: LabResult, name: string): string {
  const [a, b, c] = answerOf(r);
  return [
    [`“${t.name}”`, t.apart?.length ? `with ${numbersSaid(t.apart)}` : null].filter(Boolean).join(' '),
    `${a} ${b} ${c} ${heldWords(r.held, name)}`,
    isReal(r) ? null : UNREAL,
    [openWords(r), brokeWords(r)].filter(Boolean).join(' '),
    missedWords(r),
    [r.trust?.verdict === 'too_little' ? null : luckWords(r), restWords(r), uncheckedWords(r)].filter(Boolean).join(' '),
    `${name}, ${day(t.from)} to ${lastDay(t.until)}, ${countOf(r.trades, 'trade')}.${t.madeUp ? ' The prices are made up.' : ''}`,
  ]
    .filter(Boolean)
    .join('\n');
}
/** The service writes a loss with a hyphen, and beside our own figures that looks like another sign. */
export const minus = (words: string): string => words.replace(/(?<=^|\s)-(?=\$?\d)/g, '−');
/** A count or a place on an axis, never somebody's amount. */
export const figure = (n: number, places = 0): string => numberFormatter({ maximumFractionDigits: places }, 'en-US').format(n || 0);
export const countOf = (n: number, one: string): string => `${figure(n)} ${one}${n === 1 ? '' : 's'}`;
/** The more often somebody tries, the sooner a worthless idea looks good. So the number stands beside every answer. */
export const triesWords = (n: number): string =>
  n <= 1 ? 'Your first try on this coin.' : `Your try number ${n} on this coin. The more you try, the sooner one looks good by luck.`;

/** What each cost took, in the order it is taken. What earned money says so. */
export interface Cost {
  readonly key: string;
  readonly name: string;
  /** What it adds to the result, exactly: "-73.2041". */
  readonly adds: Dec;
  /** The same in the cents it is written with. */
  readonly says: Dec;
}
export function costRows(r: LabResult, rates: LabRates): readonly Cost[] {
  const c = r.costs;
  const all: Omit<Cost, 'says'>[] = [
    { key: 'fee', name: 'Exchange fees', adds: neg(c.fee) },
    { key: 'app', name: 'INTAFACED’s fee', adds: neg(c.app) },
    { key: 'spread', name: 'Between buyer and seller', adds: neg(c.spread) },
    { key: 'slips', name: 'Worse prices than seen', adds: neg(c.slips) },
    { key: 'late', name: `Arriving ${lateWords(rates.lateMs)} late`, adds: neg(c.late) },
    { key: 'funding', name: sign(c.funding) < 0 ? 'Funding it was paid' : 'Funding it paid', adds: neg(c.funding) },
  ];
  const rows = all.filter((one) => !isZero(one.adds) || one.key !== 'app'),
    // Rounded one by one, six costs can come to a cent more than what lies between the first line and the last.
    cents = centsTo(
      rows.map((one) => one.adds),
      neg(costsOf(r)),
    );
  return rows.map((one, i) => ({ ...one, says: cents[i]! }));
}
/** Where a running sum stands after each cost, for the picture. */
export function falls(gross: Dec, rows: readonly Cost[]): readonly { readonly from: Dec; readonly to: Dec }[] {
  let at = gross;
  return rows.map((one) => {
    const from = at;
    at = add(at, one.adds);
    return { from, to: at };
  });
}
export const lateWords = (ms: number): string => (ms % 1000 === 0 ? `${ms / 1000} second${ms === 1000 ? '' : 's'}` : `${ms} ms`);
/** A hundredth of a percent, as a percent: "4.5" is "0.045%". */
const bps = (of: Dec): string => {
  const [whole = '0', part = ''] = of.split('.'),
    digits = whole.padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}${part}`.replace(/0+$/, '').replace(/\.$/, '') + '%';
};
/** What every trade is charged, a line each. What nobody has said is left out here: the page says why it can't be tested. */
export function rateRows(r: LabRates): readonly (readonly [name: string, says: string])[] {
  return [
    ['Exchange fee, each way', bps(r.fee)] as const,
    ...(r.app === null ? [] : [['INTAFACED’s fee, each way', isZero(r.app) ? 'None' : bps(r.app)] as const]),
    ...(r.spread === null ? [] : [['Between buyer and seller', bps(r.spread)] as const]),
    ['Worse price than seen', bps(r.slips)] as const,
    ['Each order arrives late by', lateWords(r.lateMs)] as const,
    ['Funding', 'As it was paid'] as const,
  ];
}

/** Below this many trades nobody can tell skill from luck, and the page says so instead of a figure. */
const ENOUGH = 30;
/** How likely plain luck is, in one sentence. It never says more than what was really played. */
export function luckWords(r: Pick<LabResult, 'trust' | 'trades' | 'net'>): string | null {
  if (!r.trust || r.trades === 0 || !isReal(r)) return null;
  const n = r.trust.luckIn100;
  if (n === null) return r.trades < ENOUGH ? fewWords(r) : null;
  const did =
    n === 0
      ? 'The same trades at random moments never did as well, in 100 plays.'
      : `The same trades at random moments did at least as well ${n === 1 ? 'once' : `${n} times`} out of 100.`;
  if (sign(r.net) <= 0) return n > 20 ? `${did} So it chose its moments no better than chance.` : did;
  return `${did} ${n <= 5 ? 'So plain luck is unlikely, which is no proof that it works.' : n <= 20 ? 'So it may be luck.' : 'So this looks like luck.'}`;
}
/** The rest of the verdict, where luck isn't the whole of it. */
export function restWords(r: Pick<LabResult, 'trust' | 'trades'>): string | null {
  const v = r.trust?.verdict;
  // Why it doesn't stand firm is said already where its money ran out (`brokeWords`).
  if (v === 'fragile') return checkOf(r, 'money_ran_out') ? null : 'It falls apart when something small is changed.';
  if (v === 'failed_held_back') return 'It didn’t hold up on the days nobody had looked at.';
  if (v === 'broken') return r.trust!.says;
  return null;
}
/** The lab's checks by the question each one answers. A new one is shown by its own name until it has a better one here. */
const ASKS: Readonly<Record<string, string>> = {
  costs: 'Costs as they really are',
  no_looking_ahead: 'It never knew the future',
  repeatable: 'Played twice, it does the same',
  enough_trades: 'Enough trades',
  tries: 'Counting your tries',
  random_moments: 'Against random moments',
  double_costs: 'With double the costs',
  one_trade: 'Without its best trade',
  small_changes: 'With slightly other numbers',
  other_prices: 'With slightly other prices',
  length: 'Enough days',
  against_the_coin: 'Against the coin',
  against_holding: 'Against simply holding',
  weekend_paper: 'Weekend reversal · paper comparison',
  size_against_the_market: 'Small enough for the market',
  funding: 'What holding cost',
  money_ran_out: 'Money left behind each trade',
  learned_by_heart: 'No old prices written down',
  dates_in_the_code: 'No dates in the code',
  unseen_days: 'A check on days you haven’t seen',
};
export const checkName = (name: string): string => ASKS[name] ?? `${name.slice(0, 1).toUpperCase()}${name.slice(1).replace(/_/g, ' ')}`;
/** A number of an idea with what it counts: "3%", "$400", "8 candles". */
export const withUnit = (one: Pick<LabNumber, 'value' | 'unit'>): string =>
  one.unit === '$' ? `$${one.value}` : one.unit === '%' || !one.unit ? `${one.value}${one.unit}` : `${one.value} ${one.unit}`;
export const numbersSaid = (of: readonly LabNumber[]): string => of.map((x) => `${x.name} ${withUnit(x)}`).join(', ');
/** What a try changed, short enough for its line: "Stop 6%, Take profit 5%". */
export const apartWords = (one: LabRow): string => (one.apart === null ? 'Other words' : numbersSaid(one.apart));

export const VERDICT: Readonly<Record<LabVerdict, string>> = {
  broken: 'Can’t be trusted',
  lost_money: 'Lost money',
  too_little: 'Too little to tell',
  maybe_luck: 'Maybe luck',
  fragile: 'Falls apart easily',
  failed_held_back: 'Failed the final check',
  not_known: 'Not known',
  nothing_against_it: 'Nothing against it',
};
/** The signs of the checks. Each has a word for who hears the page, and none is told by its colour alone. */
export const CHECK: Readonly<Record<LabCheck['state'], readonly [sign: string, word: string]>> = {
  good: ['✓', 'Passed'],
  watch: ['!', 'Watch this'],
  bad: ['✕', 'Failed'],
  not_known: ['?', 'Not known'],
};
export const ENDED: Readonly<Record<LabTrade['ended'], string>> = {
  rule: 'by its rule',
  stop: 'at the stop',
  target: 'at its target',
  turned: 'turned around',
  end: 'still open',
  broke: 'with its money used up',
};
/** What each kind of offer is, in the same two or three words everywhere. Its sign is a second way to tell them apart, next to its frame. */
export const NEAR: Readonly<Record<LabOffer['kind'], readonly [sign: string, name: string, why: string]>> = {
  almost: ['≈', 'Nearly your idea', 'What is different'],
  like_it: ['⇄', 'Partly our idea', 'What is different'],
  to_start: ['+', 'Not your idea', 'What it is'],
};
/**
 * How long a wait of the lab usually is, in the same words the lab says it in before the yes. It never counts down: the answer comes when it comes, and
 * whoever still waits after that is told that this one takes longer.
 */
export function waitWords(guess: number | null, seconds: number): string {
  if (guess === null) return 'usually takes a few minutes.';
  const least = Math.max(1, Math.floor(guess / 240)),
    most = Math.ceil((guess * 1.8) / 60),
    usual = most <= least ? 'up to a minute' : `${least} to ${most} minutes`;
  return seconds > most * 60 ? `usually takes ${usual}. This one takes longer.` : `usually takes ${usual}.`;
}
export const STEP: Readonly<Record<LabStep, string>> = {
  '1m': '1 minute',
  '5m': '5 minutes',
  '15m': '15 minutes',
  '1h': '1 hour',
  '4h': '4 hours',
  '1d': '1 day',
};
export const KEPT: Readonly<Record<LabKept['state'], string>> = {
  closed: 'Final check not used',
  opened: 'Final check used',
  spoiled: 'Final check lost',
  none: 'No final check',
};
/** The others of theirs that keep some of the same days closed. Whoever opens these opens theirs. */
export const twinsOf = (idea: LabIdea, all: readonly LabIdea[]): readonly LabIdea[] =>
  all.filter(
    ({ id, coin, kept }) =>
      id !== idea.id && coin === idea.coin && kept.state === 'closed' && kept.from < idea.kept.until && kept.until > idea.kept.from,
  );
/** Several ideas by name, as a sentence says them: “a”, “b” and 3 more. */
export function ideasSaid(names: readonly string[]): string {
  const shown = names.slice(0, names.length > 3 ? 2 : 3).map((one) => `“${one}”`),
    more = names.length - shown.length,
    all = more ? [...shown, `${more} more`] : shown;
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}
/** How long somebody held it: "3 hours", "2 days". */
export function heldFor(ms: number): string {
  const h = Math.max(1, Math.round(ms / 3_600_000));
  return h < 48 ? countOf(h, 'hour') : countOf(Math.round(h / 24), 'day');
}
/** Pasted code of a chart, told by what only such code has. */
export const isPine = (t: string): boolean => /\/\/\s*@version\s*=|\b(?:strategy|indicator)\s*\(/.test(t);

/** Ideas anybody has had. Pressing one only writes it into the field. */
export const EXAMPLES: readonly { readonly name: string; readonly says: (coin: string) => string }[] = [
  { name: 'Buy the dip', says: (c) => `Buy ${c} when it falls 5% in a day, sell when it's up 3%, stop at 4%` },
  {
    name: 'Follow the trend',
    says: (c) => `Buy ${c} on the 1 hour chart when the 20 EMA crosses above the 50 EMA, sell when it crosses back below, stop at 5%`,
  },
  {
    name: 'Buy the breakout',
    says: (c) => `Buy ${c} on the 4 hour chart when it closes above the highest high of the last 20 candles, take profit at 8%, stop at 4%`,
  },
  {
    name: 'Against the crowd',
    says: (c) => `Buy ${c} on the 1 hour chart when the 14 RSI falls below 30, sell when it rises above 55, stop at 6%`,
  },
  {
    name: 'Bet on a fall',
    says: (c) => `Short ${c} on the 4 hour chart when the 20 SMA crosses below the 50 SMA, take profit at 6%, stop at 3%`,
  },
];
/** The coins somebody may have named in a sentence, by the letters a market has or by what people call them. */
const CALLED: Readonly<Record<string, string>> = {
  bitcoin: 'BTC',
  ethereum: 'ETH',
  ether: 'ETH',
  solana: 'SOL',
  hyperliquid: 'HYPE',
  dogecoin: 'DOGE',
  ripple: 'XRP',
};
/** What the lab itself proposes in its question, so that it can be pressed instead of typed. */
export const offerIn = (why: string): string | null => {
  const [, said, coin] = /Say "([^"]+)" instead|write (\$\w+)/.exec(why) ?? [];
  return said ?? coin ?? null;
};
/** The words that say how long a candle is. Another length takes their place: two of them in one sentence would be a new question. */
export const chartIn = (text: string): string | null =>
  /\bon (?:the |a )?(?:\d+[ -]?)?(?:m|min|minutes?|h|hours?|hourly|d|days?|daily)[ -](?:charts?|candles?|timeframe)\b/i.exec(text)?.[0] ??
  null;
/** Code never says its market: an id such as "S" or a variable is no coin, and the lab reads none from it either. */
export function coinIn(text: string, coins: readonly string[]): string | null {
  if (isPine(text)) return null;
  for (const word of text.match(/[A-Za-z0-9]+/g) ?? []) {
    const named = CALLED[word.toLowerCase()];
    if (named) return named;
    // Short names are words too ("ME", "IN"), so only the best known ones count in small letters.
    // A market keeps its own letters: kPEPE is one, KPEPE isn't.
    if (coins.includes(word)) return word;
    if (/^(btc|eth|sol|xrp|doge|hype|bnb)$/i.test(word) && coins.includes(word.toUpperCase())) return word.toUpperCase();
  }
  return null;
}
