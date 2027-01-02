/** The total, small, at the top of the page once the large one has gone under it. A touch brings the page back to its first line. */
import type { JSX } from 'react';
import { useLive } from '../../base/use-live.ts';
import { madeBy, madeUntil, shareOf } from '../../base/made.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { pct, tone, whole } from '../columns/figure.ts';
import { usePartOnly, useUnread } from '../columns/state.tsx';
import { known } from '../columns/trail.ts';
import { ROOMS, type Room } from './dock-rooms.ts';

export function Pin({ room, up }: { room: Room; up(): void }): JSX.Element {
  const plug = usePlug(),
    who = useKnown(plug.who),
    a = known(useLive(plug.account)),
    unread = useUnread().length > 0,
    part = usePartOnly() || unread,
    // a part of it would stand here without a word that it is one
    all = part ? null : a?.everything,
    c = madeUntil(useLive(plug.change('1D', 'everything')), all),
    did = c ? madeBy(c) : null,
    // nor does what a part of it made: the page says neither while a place couldn’t be read
    share = c && !unread ? shareOf(c) : null;
  return (
    <>
      <i className="edge" aria-hidden />
      <button type="button" className="pin float" tabIndex={-1} aria-label="Back to the top" onClick={up}>
        {room === 'home' && !(who?.as === 'visitor' && !all) ? (
          <>
            <b>{all ? whole(all) : '–'}</b>
            {share ? <span className={tone(did)}>{pct(share)}</span> : null}
          </>
        ) : (
          <b>{ROOMS.find(([r]) => r === room)![1]}</b>
        )}
      </button>
    </>
  );
}
