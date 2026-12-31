/** The open trades of the last visit, for as long as nobody has read the newest. */
import { NOT_YET } from '../../base/known.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Plug, Position } from '../../plug.ts';
import { hour, usePlug } from './kit.tsx';
import { sinceWhen } from './rest.tsx';

const ANY = (): boolean => true;
interface LastTrades {
  readonly all: readonly Position[];
  /** What the card says of when they are. */
  readonly from: string;
}
/** Null once the newest are here, or where nothing is kept of a last visit. `all` is empty where it is known that none were open then. */
export function useLastVisit(): LastTrades | null {
  const plug = usePlug(),
    now = usePart(plug.positions, ANY),
    seen = useLive(plug.seen?.positions ?? NOT_YET);
  if ('value' in now || !('value' in seen)) return null;
  const at = sinceWhen(seen) ?? (now.is === 'unknown' ? hour(seen.at) : null);
  return { all: [...seen.value].sort((a, b) => Number(b.value) - Number(a.value)), from: at ? `As of ${at}` : 'Reading the newest…' };
}
/**
 * Null also where there were none. They are only drawn: one of them may be closed by now, so nothing beside them closes, halves or protects anything.
 */
export function useLastTrades(): LastTrades | null {
  const visit = useLastVisit();
  return visit?.all.length ? visit : null;
}
/** The same plug with the trades and orders of the last visit in it, for the lines that say what waits for a price. Only to draw from, like all of `seen`. */
export const asSeen = (plug: Plug): Plug => ({
  ...plug,
  positions: plug.seen?.positions ?? plug.positions,
  orders: plug.seen?.orders ?? plug.orders,
});
