/**
 * The phone's account is one long page, and its parts are read at the same moment but answered one after the other. A part is drawn once everything over
 * it was answered, so nothing that can be pressed moves away under a thumb because something above it came late.
 */
import { useEffect, useState } from 'react';
import type { Live } from '../../plug.ts';
import { useAll } from '../../base/use-live.ts';
import { known } from '../columns/trail.ts';
import { usePlug } from '../columns/kit.tsx';

/** After this the whole page stands there, whatever is still out: nobody waits for one slow answer to freeze their account. */
export const LONGEST_MS = 2000;
/** How many of the three parts stand still: how safe it is, what happened, and who they are. `left`: what a freeze left was read too. Everything is read from the start. */
export function useInTurn(left: boolean, news: number): number {
  const plug = usePlug(),
    { person, protected: kept, daily } = plug,
    closes = known(daily?.inbox.read())
      ?.list.slice(0, news)
      .some((m) => m.closes),
    parts: readonly (readonly (Live<unknown> | undefined)[])[] = [
      [
        plug.who,
        person?.security,
        person?.standing,
        person?.devices,
        person?.me,
        person?.reach,
        kept?.here,
        ...(known(kept?.here.read()) === true ? [kept?.offer, kept?.accounts, kept?.helps] : []),
      ],
      // What a close made is in its order's record, and makes its words longer.
      [daily?.inbox, ...(closes ? [plug.records, plug.positions] : [])],
      [person?.telling, plug.nextDoor],
    ],
    [late, set] = useState(false),
    all = parts.flat().filter((one) => one !== undefined);
  useAll(all, `${parts.map((p) => p.map((one) => (one ? 1 : 0)).join('')).join(' ')}`);
  useEffect(() => {
    const timer = setTimeout(() => set(true), LONGEST_MS);
    return () => clearTimeout(timer);
  }, []);
  const reading = parts.findIndex((part, i) => (i === 0 && !left) || part.some((one) => one?.read().is === 'loading')),
    now = late || reading < 0 ? parts.length : reading,
    // What stood there once stays, also while something is read anew.
    [most, keep] = useState(now);
  if (now > most) keep(now);
  return Math.max(now, most);
}
