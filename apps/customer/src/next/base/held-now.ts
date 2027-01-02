/** What covers a trade this moment, for a first picture. The rest that is said of it stands in `held.ts`. */
import type { Danger, Known, Position } from '../plug.ts';
import { coverOf, unsureSays, type Cover } from './cover.ts';
import { stopNoun } from './stop-words.ts';
import type { Held } from './held.ts';

/** A cached position keeps its last prices but cannot certify today's exits. */
export const aged = (p: Position): Position => (p.guardsRead === 'known' ? { ...p, guardsRead: 'old' } : p);
/** How much of it its stop closes. */
const coverIn = ({ read, guards, ...h }: Held): Cover => coverOf({ ...h, guards: guards && [...guards], guardsRead: read });
/** A previous stop can still be drawn at its old price, but only a fresh read says what protects the position now. */
export function currentStop(p: Position | Held): Cover {
  const read = 'read' in p ? p.read : p.guardsRead;
  if (p.stop && read !== 'known') return { is: 'unread' };
  return 'read' in p ? coverIn(p) : coverOf(p);
}
/** Whether its stops can be counted on: the risk reader checks which of them can fill before liquidation. What that costs is said only by `at-stops.ts`. */
export function stopRisk(p: Position, risks: Known<readonly Danger[]> | undefined) {
  const c = currentStop(p),
    d =
      risks?.is === 'known'
        ? risks.value.find(
            (x) =>
              !x.draft &&
              x.market === p.market &&
              (x.kind === 'stop' || x.kind === 'no stop' || x.kind === 'late stop' || x.kind === 'stop fired'),
          )
        : undefined;
  if (c.is === 'fired' || (d?.kind === 'stop fired' && p.fired)) return { is: 'fired' } as const;
  if (c.is === 'unread') return c;
  if (d?.kind === 'stop fired') return { is: 'unsafe', why: d.title ?? 'Its stop fired' } as const;
  if (c.is === 'none' || c.is === 'late') return c;
  // The risk reader calls the uncovered part "no stop" too. Its cost is the worst case, never the loss at this stop.
  const conditional = p.guards?.some((g) => g.kind === 'stop' && g.state === 'armed' && (g.limit != null || g.rests === 'ours'));
  if ((d?.kind === 'no stop' && (c.is === 'whole' || conditional)) || d?.kind === 'late stop')
    return { is: 'unsafe', why: d.title ?? d.words } as const;
  if (p.unread?.includes('liquidation')) return { is: 'unsafe', why: 'Its liquidation price isn’t known' } as const;
  if (d?.cost == null && conditional) return { is: 'unsafe', why: 'A stop may not fill' } as const;
  if (c.is === 'unsure') {
    const why = unsureSays(c, stopNoun(p.side));
    return { is: 'unsafe', why: why.charAt(0).toUpperCase() + why.slice(1) } as const;
  }
  return c;
}
