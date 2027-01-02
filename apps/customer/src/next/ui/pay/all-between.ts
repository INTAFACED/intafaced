/** All that is between them and others, in the order in which it needs them: the same list on the phone and on the Mac. */
import { useKnown } from '../columns/kit.tsx';
import type { Pay, PayItem } from '../../plug/pay.ts';
import { goesOn, needsMe, timesOf } from './words.ts';

/** It may have gone out, and nobody can say, or a freeze kept it back. Whoever doesn't see it pays a second time, or never. */
const isOpen = (x: PayItem): boolean => ['not there', 'unsure', 'not paid'].includes(x.state);
export interface Between {
  /** It asks for an answer. */ needs: readonly PayItem[];
  /** Nobody can say yet whether it went. */ unsure: readonly PayItem[];
  on: readonly PayItem[];
  done: readonly PayItem[];
}
/** Null: it isn't read yet, so nobody can say that there is nothing. */
export function useBetween(pay: Pay | null | undefined): Between | null {
  const items = useKnown(pay?.items),
    elsewhere = useKnown(pay?.elsewhere);
  if (!items || !elsewhere) return null;
  const listed = new Set(items.map((x) => x.id)),
    // What a running repeat has paid already is over, whatever comes after it.
    times = items.flatMap(timesOf).filter((x) => !listed.has(x.id)),
    all = [...elsewhere.filter((x) => !listed.has(x.id)), ...items, ...times].sort((a, b) => b.at - a.at),
    of = (x: PayItem): keyof Between => (needsMe(x) ? 'needs' : isOpen(x) ? 'unsure' : goesOn(x) ? 'on' : 'done'),
    only = (which: keyof Between): readonly PayItem[] => all.filter((x) => of(x) === which);
  return { needs: only('needs'), unsure: only('unsure'), on: only('on'), done: only('done') };
}
