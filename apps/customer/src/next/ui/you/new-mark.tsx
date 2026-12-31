/** Quiet unread/frozen indicators shown in the top bar and phone dock, kept separate from the full News list. */
import { useContext, type JSX } from 'react';
import { useFrozen, useStands } from '../../base/frozen.ts';
import { usePart } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import { Mark } from './bits.tsx';

/** The quiet sign at the name, in every room: something is new. Urgent is said by its shape and its words too. */
export function NewMark(): JSX.Element {
  const { plug } = useContext(HouseIs),
    stands = useStands(plug);
  return (
    <>
      <FrozenIn plug={plug} />
      {stands && plug.daily ? <NewIn inbox={plug.daily.inbox} /> : null}
    </>
  );
}
/** The same sign where the name isn't in sight: on the phone it sits at Home, because that is the way to the name. */
export function NewDot(): JSX.Element | null {
  const { plug } = useContext(HouseIs),
    stands = useStands(plug);
  return stands && plug.daily ? <NewIn inbox={plug.daily.inbox} /> : null;
}
/** While it is frozen, every room says so: whoever wonders why nothing can be sent finds the reason at their name. */
function FrozenIn({ plug }: { plug: Plug }): JSX.Element | null {
  return useFrozen(plug) ? (
    <span className="y-frozen">
      <Mark of="cold" />
      Frozen
    </span>
  ) : null;
}
function NewIn({ inbox }: { inbox: NonNullable<Plug['daily']>['inbox'] }): JSX.Element | null {
  const n = usePart(inbox, (b) => `${b.unread}|${b.list.some((m) => !m.read && m.weight === 'urgent') ? 1 : 0}`),
    [count, urgent] = ('value' in n ? n.value : '0|0').split('|');
  if (!Number(count)) return null;
  const words = `${count} new${urgent === '1' ? ', one can’t wait' : ''}`;
  return <i className={`y-new${urgent === '1' ? ' urgent' : ''}`} role="img" aria-label={words} title={words} />;
}
