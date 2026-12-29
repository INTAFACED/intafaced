/** Quiet unread/frozen indicators shown in the top bar and phone dock, kept separate from the full News list. */
import { useCallback, useContext, useEffect, useState, type JSX, type ReactNode } from 'react';
import { freeMoments } from '../../base/free.ts';
import { usePart } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import { Mark } from './bits.tsx';

/** Without an answer about the account the signs are asked for all the same after this long, however busy the page is. */
const STANDS_MS = 3_000;
/** Where a page has stood once, a sign that is drawn anew, as in the next room, waits for nothing. */
const stood = new WeakSet<Plug>();

/** What the signs say is asked for only once the page stands: their questions would go out among those its first figures wait for. */
function OnceItStands({ children }: { children: ReactNode }): JSX.Element {
  const { plug } = useContext(HouseIs),
    [may, set] = useState(() => stood.has(plug)),
    go = useCallback((): void => {
      stood.add(plug);
      set(true);
    }, [plug]);
  return may ? <>{children}</> : <Waits plug={plug} go={go} />;
}
function Waits({ plug, go }: { plug: Plug; go(): void }): null {
  const account = usePart(plug.account, () => null).is,
    positions = usePart(plug.positions, () => null).is,
    stands = account !== 'loading' && positions !== 'loading';
  useEffect(() => {
    const late = setTimeout(go, STANDS_MS);
    return () => clearTimeout(late);
  }, [go]);
  useEffect(() => {
    if (!stands) return;
    const over = new AbortController();
    void freeMoments(over.signal)().then(() => {
      if (!over.signal.aborted) go();
    });
    return () => over.abort();
  }, [stands, go]);
  return null;
}

/** The quiet sign at the name, in every room: something is new. Urgent is said by its shape and its words too. */
export function NewMark(): JSX.Element {
  const { daily, person } = useContext(HouseIs).plug;
  return (
    <OnceItStands>
      {person ? <FrozenIn standing={person.standing} /> : null}
      {daily ? <NewIn inbox={daily.inbox} /> : null}
    </OnceItStands>
  );
}
/** The same sign where the name isn't in sight: on the phone it sits at Home, because that is the way to the name. */
export function NewDot(): JSX.Element | null {
  const { daily } = useContext(HouseIs).plug;
  return daily ? (
    <OnceItStands>
      <NewIn inbox={daily.inbox} />
    </OnceItStands>
  ) : null;
}
/** While it is frozen, every room says so: whoever wonders why nothing can be sent finds the reason at their name. */
function FrozenIn({ standing }: { standing: NonNullable<Plug['person']>['standing'] }): JSX.Element | null {
  const is = usePart(standing, (s) => s.is);
  return 'value' in is && is.value === 'frozen' ? (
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
