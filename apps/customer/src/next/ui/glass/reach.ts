/** How far back the big line goes: never further than there is something to see. On the desktop and on the phone. */
import { useMemo } from 'react';
import type { Point } from '../../plug.ts';
import { seenOf, useKnown, usePlug } from '../columns/kit.tsx';
import { exactGain, madeBy, madeSince, madeUntil, missedIn, shareOf, sinceWords } from '../../base/made.ts';
import { useLive } from '../../base/use-live.ts';
import type { Change, Counted, Dec, Live } from '../../plug.ts';
import { forPeople } from '../columns/state.tsx';
import { dayWord, rangeOf, spanOf, type Span } from '../sheet/moment.ts';

export const fits = (points: readonly Point[] | null, ms: number): number => {
  const first = points?.find((p) => p.v > 0)?.t,
    age = first ? (Date.now() - first) * 1.02 : 0;
  return first && age < ms * 0.94 ? Math.max(3_600_000, age) : ms;
};
/** Only the spans that would show more than the one before. */
export function useSpans(all: readonly (readonly [Span, string])[]): readonly (readonly [Span, string])[] {
  const plug = usePlug(),
    // the line of a year is a read of the exchange for each coin: only without the plain answer
    began = useKnown(plug.began),
    year = useKnown(plug.began ? undefined : plug.worth('1Y', 'everything')),
    first = began ?? year?.find((p) => p.v > 0)?.t;
  return useMemo(() => all.filter((_, i) => i < 2 || !first || spanOf(all[i - 1]![0]).ms < Date.now() - first), [first, all]);
}
/** That a figure can't be known now, and why, where the reason is one for people. */
export const notYet = (why: string, what = 'This'): string =>
  forPeople(why) ? `${what} isn’t known: ${why[0]!.toLowerCase()}${why.slice(1, -1)}` : `${what} can’t be read right now`;
const NEVER: Live<Change> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** What a place made in the last 24 hours, in cents, up to `sum`, which stands beside it. Null: not known up to there, or nobody asks. */
export function useMadeInADay(of: Counted | null, sum: Dec | null | undefined): Dec | null {
  const plug = usePlug(),
    c = madeUntil(useLive(of ? plug.change('1D', of) : NEVER), sum);
  return c && madeBy(c);
}
/** What the span on the line brought. "Today" is the calendar day, as in Activity, so the last 24 hours never carry that name. Money that was added or taken out is no gain and no loss, so it is never in it; the share counts it as money that was there. */
const SAYS: Record<Span, string> = { day: 'in 24h', week: 'in a week', month: 'in a month', quarter: 'in 3 months', year: 'in a year' };
/** `why`: it can't be known now, and this is the reason, in words. `checking`: a trade of theirs isn't in it yet. `late`: one never will be, so `word` says since when it is counted. */
export function useGain(span: Span): {
  did: Dec | null;
  share: Dec | null;
  word: string;
  why: string | null;
  checking: boolean;
  late: boolean;
} {
  const plug = usePlug(),
    k = useLive(plug.change(rangeOf(span), 'everything')),
    total = useKnown(seenOf(plug).account)?.everything,
    // Whoever began in the last 24 hours has read it there already. Counted in the longer steps of this span the same time comes out a cent or two off.
    began = useKnown(plug.began),
    again = span !== 'day' && !!began && Date.now() - began < spanOf('day').ms,
    c = again ? null : madeSince(k, total),
    points = useKnown(plug.worth(rangeOf(span), 'everything')),
    ms = spanOf(span).ms,
    young = span !== 'day' && fits(points, ms) < ms,
    first = points?.find((p) => p.v > 0);
  return {
    did: c && exactGain(c),
    share: c ? shareOf(c) : null,
    // what they had before a gap isn't known, so that isn't their beginning
    word: sinceWords(c) ?? (!young ? SAYS[span] : first?.gap ? `since ${dayWord(first.t)}` : 'since you began'),
    why: k.is === 'unknown' && !again ? k.why : null,
    checking: !again && 'value' in k && !!k.value.misses && !c && missedIn(k.value)?.from !== null,
    late: 'value' in k && missedIn(k.value) !== null,
  };
}
