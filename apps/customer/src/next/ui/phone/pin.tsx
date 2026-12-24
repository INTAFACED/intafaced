/** The total, small, at the top of the page once the large one has gone under it. A touch brings the page back to its first line. */
import type { JSX } from 'react';
import { useLive } from '../../base/use-live.ts';
import { add } from '../../base/dec.ts';
import { cash, pct, tone, useKnown, usePlug } from '../columns/kit.tsx';
import { usePartOnly } from '../columns/state.tsx';
import { known } from '../columns/trail.ts';
import { ROOMS, type Room } from './dock.tsx';

export function Pin({ room, up }: { room: Room; up(): void }): JSX.Element {
  const plug = usePlug(),
    a = known(useLive(plug.account)),
    part = usePartOnly(),
    // a part of it would stand here without a word that it is one
    all = part ? null : a?.everything,
    c = useKnown(plug.change('1D', 'everything')),
    did = c ? [c.trading, c.coins, c.funding, c.fees].reduce((x, y) => add(x, y), '0') : null,
    share = did && c && Number(c.from) ? (Number(did) / Number(c.from)).toFixed(6) : null;
  return (
    <>
      <i className="edge" aria-hidden />
      <button type="button" className="pin float" tabIndex={-1} aria-label="Back to the top" onClick={up}>
        {room === 'home' ? (
          <>
            <b>{all ? cash(all).split('.')[0] : '–'}</b>
            {share ? <span className={tone(did)}>{pct(share)}</span> : null}
          </>
        ) : (
          <b>{ROOMS.find(([r]) => r === room)![1]}</b>
        )}
      </button>
    </>
  );
}
