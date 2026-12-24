/** The line of an account that was only read, as `Plug.worth` gives Home its own: `worth: worthOf(found)` in the plug of such an account. */
import type { Known, Live, Plug, Point, Range } from '../../plug';
import type { Found } from '../../plug/copy';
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
