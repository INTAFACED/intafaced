/** The list of what happened while some of what it is made of is still being read. */
import type { Activity, Drawn } from '../../plug/money.ts';

/**
 * What was known at the last whole reading doesn't go because one list is slow: its lines stay among the new ones, until all of them are there.
 * `kept`: that reading, only where the question is the same one.
 */
export function withKept(now: Activity | null, kept: Pick<Drawn, 'lines' | 'gaps' | 'more'> | null): Activity | null {
  if (!kept || (now && !now.coming?.length)) return now;
  if (!now) return { ...kept, sums: null };
  const here = new Set(now.lines.map((l) => l.id)),
    // the end of a page that goes on: what is older comes with the next one
    end = now.more ? (now.lines.at(-1)?.at ?? -Infinity) : -Infinity,
    gone = kept.lines.filter((l) => !here.has(l.id) && !l.pending && l.at >= end);
  return gone.length ? { ...now, lines: [...now.lines, ...gone].sort((a, b) => b.at - a.at) } : now;
}
