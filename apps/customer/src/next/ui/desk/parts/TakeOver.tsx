/** What the desk says and offers to whoever has no account yet. */
import { recordedOn } from '../../../base/recorded';
import { later } from '../../columns/later.tsx';
import { toOwnTrades } from '../../replay/own-trades';
import { Icon, useFeed, usePlug, useShell, val } from '../core';

/** They look around without an account of their own, at the desk as it is now. */
export function useVisits(): boolean {
  const p = usePlug(),
    who = val(useFeed(p.who));
  return p.mode !== 'watching' && p.replayAt === undefined && who?.as === 'visitor';
}
/** Nobody is signed in here, and the desk has a better word for that than "Sign in to see it." */
export function useGuest(): boolean {
  return useVisits() && recordedOn();
}

/** Their own trades are one press away too: where Home reads a public address, or borrows an account. The cursor stands in the field already. */
export function useOwnTrades(): () => void {
  const p = usePlug(),
    { go } = useShell();
  return () => toOwnTrades(p, () => go('home'), false);
}

/** Stands in the empty Positions box of a desk nobody is signed in to. */
export const TakeOver = later(() => import('./RecordedTrade').then((m) => m.RecordedTrade));

/** What a panel about their own account says to somebody who has none here: the door, never "Sign in to see it." with nothing to press. */
export function GuestDoor({ says }: { says: string }) {
  const { go } = useShell();
  return (
    <>
      <p className="muted">{says}</p>
      <button type="button" className="primary" onClick={() => go('door')}>
        Sign in
      </button>
      <div className="moneyLines">
        <button type="button" className="spread" onClick={() => go('door', undefined, 'new')}>
          Create an account
          <Icon name="arrow" size={13} />
        </button>
      </div>
    </>
  );
}

/** Stands in the empty account box. */
export function GuestAccount() {
  const { go } = useShell();
  return (
    <div className="guestAccount">
      <span>No account open</span>
      <small>Prices, charts and books here are live.</small>
      <i className="grow" />
      <button type="button" className="spread" onClick={() => go('door')}>
        Sign in
        <Icon name="arrow" size={13} />
      </button>
      <button type="button" className="spread" onClick={() => go('door', undefined, 'new')}>
        Create an account
        <Icon name="arrow" size={13} />
      </button>
    </div>
  );
}
