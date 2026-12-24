/** The line of an account that was only read, as `Plug.worth` gives Home its own: `worth: worthOf(found)` in the plug of such an account. */
import type { Known, Live, Plug, Point, Range } from '../../plug';
import type { CopyNow, Found } from '../../plug/copy';
import type { createRemembered } from '../remembered';
import { derive } from '../store';
import { sinceRange } from '../money/past';

const NOT_KNOWN = 'What it was worth before isn’t known';
const NOT_ALONE = 'Hyperliquid only says what everything there was worth together';

export function worthOf({ history, at }: Pick<Found, 'history' | 'at'>): Plug['worth'] {
  const still = <T>(value: Known<T>): Live<T> => ({ read: () => value, watch: () => () => undefined });
  const lines = new Map<Range, Live<readonly Point[]>>();
  const why = (words: string) => still<readonly Point[]>({ is: 'unknown', why: words });
  const [none, alone] = [why(NOT_KNOWN), why(NOT_ALONE)];
  return (range, of) => {
    if (!history?.points.length) return none;
    if (of !== 'everything') return alone;
    const known = lines.get(range) ?? still({ is: 'known', value: sinceRange(history.points, range), at });
    lines.set(range, known);
    return known;
  };
}

/** A return visit needs the first day and peak, even when only the practice trades are left on the server.
 * The existing last-seen cache checks person, wallet and venue, and clears on sign-out. Keep no address or trade here.
 */
export function copyHistory(now: Live<CopyNow>, remember: ReturnType<typeof createRemembered>['remembered']): Live<Found['history']> {
  type Line = { copied: number; from: number; history: Found['history'] };
  const line = derive((get): Known<Line> => {
    const current = get(now);
    if (!('value' in current)) return current;
    const copy = current.value.at === 'copied' && current.value.made.address ? current.value : null;
    return {
      ...current,
      value: { copied: copy?.made.copied ?? 0, from: copy?.made.at ?? 0, history: copy?.found?.history ?? null },
    };
  });
  const seen = remember('copy-line', line, {
    // A cleared, borrowed or forgotten account overwrites the previous line. A late answer for the same copy keeps it.
    keep: (one) => (one.copied && !one.history ? null : one),
    fill: (_get, one, last) => (!one.history && one.copied && one.copied === last.copied && one.from === last.from ? last : null),
  });
  return derive((get): Known<Found['history']> => {
    // Never offer an old line while the server is still finding out which copy is here.
    const current = get(line);
    if (!('value' in current)) return current;
    const answer = get(seen);
    return 'value' in answer ? { ...answer, value: answer.value.history } : answer;
  });
}
