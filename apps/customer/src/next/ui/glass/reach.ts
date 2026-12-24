/** How far back the big line goes: never further than there is something to see. On the desktop and on the phone. */
import { useMemo } from 'react';
import type { Point } from '../../plug.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { add } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { rangeOf, spanOf, type Span } from '../sheet/moment.ts';

export const fits = (points: readonly Point[] | null, ms: number): number => {
  const first = points?.find((p) => p.v > 0)?.t,
    age = first ? (Date.now() - first) * 1.02 : 0;
  return first && age < ms * 0.94 ? Math.max(3_600_000, age) : ms;
};
/** Only the spans that would show more than the one before. */
export function useSpans(all: readonly (readonly [Span, string])[]): readonly (readonly [Span, string])[] {
  const plug = usePlug(),
    first = useKnown(plug.worth('1Y', 'everything'))?.find((p) => p.v > 0)?.t;
  return useMemo(() => all.filter((_, i) => i < 2 || !first || spanOf(all[i - 1]![0]).ms < Date.now() - first), [first, all]);
}
/** What the span on the line brought. Money that was added or taken out is no gain and no loss, so it is never in it; the share counts it as money that was there. */
const SAYS: Record<Span, string> = { day: 'today', week: 'in a week', month: 'in a month', quarter: 'in 3 months', year: 'in a year' };
export function useGain(span: Span): { did: Dec | null; share: Dec | null; word: string } {
  const plug = usePlug(),
    c = useKnown(plug.change(rangeOf(span), 'everything')),
    points = useKnown(plug.worth(rangeOf(span), 'everything')),
    ms = spanOf(span).ms,
    young = span !== 'day' && fits(points, ms) < ms;
  const did = c ? [c.trading, c.coins, c.funding, c.fees].reduce((x, y) => add(x, y), '0') : null,
    had = c ? Number(c.from) + Math.max(0, Number(c.deposits)) : 0;
  return { did, share: did && had > 0 ? (Number(did) / had).toFixed(6) : null, word: young ? 'since you began' : SAYS[span] };
}
