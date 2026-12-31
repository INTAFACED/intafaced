/**
 * "Can I afford this?", in one sentence before a trade opens: what it loses at its stop, what all open trades could lose together, and what that leaves for
 * the bills due next. No figure is worked out here that a screen shows already: the losses are the preview's and the dangers' own, and the money outside
 * trading is `plug.spend`. A loss is rounded up and what is left is rounded down. What nobody knows is said, and never guessed.
 */
import type { Bill, Danger, Dec, Draft, MarketId, Position, Preview } from '../plug.ts';
import type { SpendNow } from '../plug/spend.ts';
import { add, cmp, isDec, neg, round, sign, sub } from './dec.ts';
import { stopOf, wholeAhead } from './exits.ts';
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
  readonly name: (market: MarketId) => string;
  readonly now: number;
}
export interface Afford {
  readonly words: string;
  /** Not enough is left for a bill. */
  readonly short: boolean;
}

const DAY = 86_400_000,
  AHEAD = 45;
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

/** Null: it opens nothing. A coin that is bought to own never gets here (`useAfford`). */
export function afford(f: AffordFacts): Afford | null {
  const { draft, preview: v } = f;
  if ((draft.do !== 'open' && draft.do !== 'ladder') || (v.effect !== 'opens' && v.effect !== 'adds')) return null;
  if (draft.do === 'open' && draft.closesOnly) return null;
  const guard = stopNoun(draft.side),
    held = f.positions?.find((p) => p.market === draft.market) ?? null,
    adds = v.effect === 'adds',
    stop = stopOf(v);
  if (!stop.at) return { words: `Without an ${guard} nobody can say what this trade can cost you.`, short: false };
  // At the stop something is left over: there is nothing to afford.
  if (stop.makes === null || sign(stop.makes) >= 0) return null;
  const own = neg(stop.makes),
    first = `At its ${guard} this trade loses about ${dollars(own, 'ceil')}`,
    say = (words: string, short = false): Afford => ({ words, short });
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
    part = f.spend.parts.some((p) => p.amount === null),
    ends = `${so}, and ${others.length || adds ? 'that leaves you' : 'leaves you'} ${part ? 'at least ' : ''}${dollars(left, 'floor')}`;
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
  if (!next) return say(`${ends}.`);
  return say(
    bills.length === 1
      ? `${ends}. ${next.name}, ${dollars(next.amount, 'ceil')} ${dueIn(next.days)}, is covered.`
      : `${ends}. Your next ${bills.length} bills, ${dollars(due, 'ceil')}, are covered.`,
  );
}
