/** Which findings are said, and which of them come first. */
import { ratio, str, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { chartValue } from '../../../shared/chart-value';
import type { Finding, FindingId } from '../../plug/reading';
import type { Found, Past } from './habits';

/** How little people know this of themselves, against how much money it is about. */
const TELLS: Partial<Record<FindingId, number>> = {
  costs: 1.1,
  'quick trades': 1.3,
  'market price': 0.9,
  'coin that carries': 1.1,
  side: 1.1,
  held: 1.1,
  'right after a loss': 1.3,
  'larger after a loss': 1.2,
  'after a bad start': 1.3,
  'busy days': 1.1,
  'added while behind': 1.2,
  'largest trades': 0.9,
  'few losses': 1.1,
  'few wins': 1.1,
  'given back': 0.9,
  liquidations: 1.1,
};
/** What goes well surprises nobody as much as what doesn't. */
const GOOD = 0.4;
const BEST = 5;

/** All that somebody's trades won and lost, without a sign: what a finding is about is measured against it. */
const scaleOf = ({ facts }: Past): Scaled => sumOf(facts.map((one) => (one.result < ZERO ? -one.result : one.result)));
/** The most important first. What it is about counts by its root: ten times the money isn't ten times as important. */
export function ordered(found: readonly Found[], past: Past): Found[] {
  const scale = scaleOf(past);
  const worth = (one: Found) =>
    (TELLS[one.id] ?? 1) *
    (one.good ? GOOD : 1) *
    Math.sqrt(Math.min(1, chartValue(str(ratio(one.stake, scale > ZERO ? scale : 1n) ?? ZERO))));
  return [...found].sort((a, b) => worth(b) - worth(a));
}

/** One of each theme, so that five sentences are five different things, and one of them is something that goes well where there is one. */
function each(habits: readonly Found[], most: number): Found[] {
  const said = new Set<Found['theme']>();
  const all = habits.filter((one) => !said.has(one.theme) && said.add(one.theme));
  const first = all.slice(0, most);
  const good = all.find((one) => one.good);
  return most > 1 && good && !first.includes(good) ? [...first.slice(0, most - 1), good] : first;
}
export interface Parts {
  /** What stands open, the most important first. */
  readonly open: readonly Finding[];
  readonly lately: readonly Finding[];
  /** How they trade, `ordered`. */
  readonly habits: readonly Found[];
}
/**
 * "Read my trading": what stands open says the first sentence, or their last trade where nothing does, and how they trade comes under it. While
 * the past is still being read the first one stands alone, so that no line moves when the others come.
 */
export function bestOf({ open, lately, habits }: Parts, reading: boolean): Finding[] {
  const first = [...open, ...lately.filter((one) => one.id === 'last trade')].slice(0, 1);
  if (reading && first.length > 0) return first;
  const own = [...first, ...each(habits, BEST - first.length).map(plain)];
  return [...own, ...[...open, ...lately].filter((one) => !own.includes(one))].slice(0, BEST);
}
export const plain = ({ stake: _stake, theme: _theme, good: _good, ...one }: Found): Finding => one;

// Only for a preview link: never to be merged.
