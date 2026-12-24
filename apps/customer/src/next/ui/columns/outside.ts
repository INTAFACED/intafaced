/** Money that came from outside or went there, for the marks on the line of everything somebody has. */
import type { Event } from '../../plug.ts';
import { useKept } from './kept.ts';
import { useKnown, usePlug } from './kit.tsx';

/**
 * In dollars, and only what is done. Read from the list that knows each of the person's places: the exchange alone calls a move into Spending a
 * withdrawal, and nothing was taken out by one.
 */
export function useOutside(): readonly Event[] {
  const plug = usePlug(),
    all = useKnown(plug.money?.activity({ what: 'money' }))?.lines,
    // whoever has no list of money has the exchange's
    only = useKnown(plug.money ? undefined : plug.events),
    done = (all ?? only ?? []).filter(
      (e) => (e.what === 'deposit' || e.what === 'withdrawal') && e.amount && e.state === 'done' && !/ in transit /.test(e.words),
    );
  return useKept([done.map((e) => e.id).join(' ')], () => done);
}
