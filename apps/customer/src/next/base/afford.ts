/**
 * "Can I afford this?", in one sentence before a trade opens: what it loses at its stop, what all open trades could lose together, and what that leaves for
 * the bills due next. No figure is worked out here that a screen shows already: the losses are the preview's and the dangers' own, the money outside
 * trading is `plug.spend`, and whether a bill is reached while the trades are open is the order's own `impact`. A loss is rounded up and what is left is
 * rounded down. What nobody knows is said, and never guessed.
 */
import type { Bill, Danger, Dec, Draft, DraftImpact, MarketId, Position, Preview } from '../plug.ts';
import type { SpendNow } from '../plug/spend.ts';
import { add, cmp, isDec, neg, round, sign, sub } from './dec.ts';
import { firstShort } from './draft-impact-words.ts';
import { stopOf, wholeAhead } from './exits.ts';
import { owedTo } from './owed-to.ts';
import { stopNoun } from './stop-words.ts';

export interface AffordFacts {
  readonly draft: Draft;
  readonly preview: Preview;
  /** Null, here and below: it couldn't be read. */
  readonly positions: readonly Position[] | null;
  readonly dangers: readonly Danger[] | null;
  /** What the whole trading account is worth now. */
  readonly equity: Dec | null;
  readonly spend: SpendNow | null;
  readonly bills: readonly Bill[] | null;
  /** What the order does to the bills while the trades are open. What they hold can't go to a bill. Null: nobody knows it. */
  readonly impact: DraftImpact | null;
  /** `Available after`, as the screen shows it and to the last digit: the missing dollars are counted from it. */
  readonly free: { readonly availableAfter: Dec | null; readonly exactAfterFree: Dec | null };
  /** The warning beside it already names the bill that falls short. */
  readonly told?: boolean;
  readonly name: (market: MarketId) => string;
  readonly now: number;
}
export interface Afford {
  readonly words: string;
  /** Not enough is left for a bill. */
  readonly short: boolean;
}

const DAY = 86_400_000,
  /** By the calendar. `live/risk/bills.ts` counts 45 begun days, so each of these is among them at any hour. */
  AHEAD = 44;
const dollars = (x: Dec, way: 'ceil' | 'floor'): string => {
  const places = cmp(x, '100') >= 0 ? 0 : 2,
    [full = '0', cents = ''] = round(x, places, way).split('.');
  return `$${full.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${places && sign(cents || '0') ? `.${cents.padEnd(2, '0')}` : ''}`;
};
const listed = (all: readonly string[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
const dueIn = (days: number): string =>
  days < 0 ? 'overdue' : days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`;
/** Whole days by the calendar, as the bills themselves count them. */
const daysTo = (b: Bill, now: number): number =>
  b.dueAt === undefined ? Math.trunc(b.dueDays) : Math.floor(b.dueAt / DAY) - Math.floor(now / DAY);

const missingWords = (
  f: AffordFacts,
  impact: DraftImpact,
  { bill, missing }: NonNullable<ReturnType<typeof firstShort>>,
  open: string,
): string => {
  const { names, together } = owedTo(impact, bill),
    own = together ? undefined : f.bills?.find((b) => b.id === bill.id);
  return `With ${open} open, ${missing ?? 'something'} is missing for ${names}${own ? `, ${dueIn(daysTo(own, f.now))}` : ''}.`;
};

/** Null: it opens nothing. A coin that is bought to own never gets here (`useAfford`). */
export function afford(f: AffordFacts): Afford | null {
  const { draft, preview: v } = f;
  if ((draft.do !== 'open' && draft.do !== 'ladder') || (v.effect !== 'opens' && v.effect !== 'adds')) return null;
  if (draft.do === 'open' && draft.closesOnly) return null;
  const guard = stopNoun(draft.side),
    held = f.positions?.find((p) => p.market === draft.market) ?? null,
    adds = v.effect === 'adds',
    stop = stopOf(v),
    heldOpen = f.positions?.some((p) => p.market !== draft.market) ? 'your trades' : 'this trade',
    lacks = f.impact && firstShort(f.impact, f.free),
    // One shortfall on a screen, and it is the one that counts only what can leave.
    missing = lacks && !f.told ? ` ${missingWords(f, f.impact!, lacks, heldOpen)}` : '',
    say = (words: string, short = false): Afford => ({ words: words + missing, short: short || missing !== '' });
  if (!stop.at) return say(`Without an ${guard} nobody can say what this trade can cost you.`);
  // At the stop something is left over: there is nothing to lose.
  if (stop.makes === null || sign(stop.makes) >= 0) return missing ? { words: missing.trim(), short: true } : null;
  const own = neg(stop.makes),
    first = `At its ${guard} this trade loses about ${dollars(own, 'ceil')}`;
  if (!f.positions || !f.dangers) return say(`${first}. What your other trades could lose can’t be read right now.`);
  const mine = adds ? wholeAhead(v, held?.stop) : stop.makes;
  if (mine === null) return say(`${first}. What the whole trade could lose isn’t known right now.`);
  const others = f.positions.filter((p) => p.market !== draft.market),
    cost = (p: Position): Dec | null => {
      const d = f.dangers!.find((x) => x.kind === 'stop' && x.market === p.market);
      return d?.cost && isDec(d.cost) ? d.cost : null;
    },
    open = others.filter((p) => cost(p) === null);
  if (open.length) {
    const bare = open.filter((p) => f.dangers!.some((x) => x.kind === 'no stop' && x.market === p.market));
    return say(
      bare.length
        ? `${first}. What all your trades could lose together nobody can say: ${listed(bare.map((p) => f.name(p.market)))} ${bare.length > 1 ? 'aren’t' : 'isn’t'} fully protected.`
        : `${first}. What ${listed(open.map((p) => f.name(p.market)))} could lose isn’t known right now.`,
    );
  }
  const whole = sign(mine) < 0 ? neg(mine) : '0',
    all = add(whole, ...others.map((p) => cost(p)!)),
    so = others.length
      ? `${first}, ${others.length === 1 ? 'both your trades' : `all ${others.length + 1} of your trades`} together ${dollars(all, 'ceil')}`
      : adds
        ? `${first}, the whole trade ${dollars(all, 'ceil')}`
        : first;
  if (f.equity === null || !f.spend) return say(`${so}. What that leaves you can’t be read right now.`);
  const rest = sub(add(f.equity, f.spend.now), all),
    left = sign(rest) < 0 ? '0' : rest,
    /** A place that couldn't be read holds more, so what is left is a part of it. */
    part = f.spend.parts.some((p) => p.amount === null);
  if (lacks) {
    // What the trades leave once they are closed is another sum than what can go to the bill now: both side by side would contradict each other.
    const later = sub(lacks.bill.cumulativeNeeded ?? lacks.bill.amount, left),
      more = !part && lacks.exact !== null && cmp(later, lacks.exact) > 0;
    const { words, short } = say(`${so}.`);
    return { words: more ? `${words} After such a loss even more is missing.` : words, short };
  }
  const ends = `${so}, and ${others.length || adds ? 'that leaves you' : 'leaves you'} ${part ? 'at least ' : ''}${dollars(left, 'floor')}`;
  if (!f.bills) return say(`${ends}. Your bills can’t be read right now.`);
  const bills = f.bills
    .filter((b) => !b.locked && isDec(b.amount) && sign(b.amount) > 0)
    .map((b) => ({ ...b, days: daysTo(b, f.now) }))
    .filter((b) => b.days <= AHEAD)
    .sort((a, b) => a.days - b.days);
  let due: Dec = '0';
  for (const [i, b] of bills.entries()) {
    due = add(due, b.amount);
    if (cmp(left, due) >= 0) continue;
    if (part) return say(`${ends}. Whether that covers ${b.name} nobody can say: some of your money can’t be read right now.`);
    return say(`${ends}, ${dollars(sub(due, left), 'ceil')} short of ${i ? 'your bills up to ' : ''}${b.name}, ${dueIn(b.days)}.`, true);
  }
  const [next] = bills;
  if (!next) {
    if (v.riskSummary && !others.length && !adds)
      return say(`Est. balance after stop loss · ${part ? 'at least ' : ''}${dollars(left, 'floor')}`);
    return say(`${ends}.`);
  }
  // The other trades keep money back that no bill can have, so without that reading nothing is called covered.
  if (
    !f.impact ||
    f.impact.unknownReasons.length ||
    !bills.every((b) => f.impact!.bills?.some((x) => x.id === b.id && x.after === 'covered'))
  )
    return say(
      `${ends}. Whether enough of it can go to ${bills.length === 1 ? next.name : `your next ${bills.length} bills`} while ${heldOpen} ${heldOpen === 'this trade' ? 'is' : 'are'} open nobody can say here.`,
    );
  return say(
    bills.length === 1
      ? `${ends}. ${next.name}, ${dollars(next.amount, 'ceil')} ${dueIn(next.days)}, is covered.`
      : `${ends}. Your next ${bills.length} bills, ${dollars(due, 'ceil')}, are covered.`,
  );
}
