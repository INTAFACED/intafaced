/** Money that came from outside or went there, for the marks on the line of everything somebody has. */
import type { Event } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { useKept } from './kept.ts';
import { useKnown, usePlug } from './kit.tsx';

/** In dollars, and only what is done. What came into the person's own wallet beside a copied account isn't on that account's line. */
export const cameOrWent = (all: readonly (Event & Pick<Partial<Line>, 'aside'>)[]): readonly Event[] =>
  all.filter(
    (e) => (e.what === 'deposit' || e.what === 'withdrawal') && !e.aside && e.amount && e.state === 'done' && !/ in transit /.test(e.words),
  );
/**
 * Read from the list that knows each of the person's places: the exchange alone calls a move into Spending a withdrawal, and nothing was taken
 * out by one.
 */
export function useOutside(): readonly Event[] {
  const plug = usePlug(),
    all = useKnown(plug.money?.activity({ what: 'money' }))?.lines,
    // whoever has no list of money has the exchange's
    only = useKnown(plug.money ? undefined : plug.events),
    done = cameOrWent(all ?? only ?? []);
  return useKept([done.map((e) => e.id).join(' ')], () => done);
}
