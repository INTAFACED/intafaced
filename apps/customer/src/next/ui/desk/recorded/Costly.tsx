/**
 * Under the trades of an account that was only read: the ten minutes that cost it most, once they were found. The recorded hour was somebody's example,
 * and here is theirs. It leads to the same page as the same words on Home, and stands nowhere before there is something to show.
 */
import { useContext, useEffect, useState } from 'react';
import { still } from '../../../base/known';
import type { Live, Time } from '../../../plug';
import { dateTime } from '../../replay/format';
import { useFeed, usePlug, useShell, val } from '../core';
import { HoursContext } from './now';

const NOBODY_LOOKED: Live<Time | null> = still<Time | null>({ is: 'unknown', why: '' });
export function Costly() {
  const address = usePlug().borrowed?.address ?? null,
    hours = useContext(HoursContext),
    { go } = useShell(),
    [looking, look] = useState(NOBODY_LOOKED),
    began = val(useFeed(looking));
  useEffect(() => look((address && hours?.ahead?.({ address })) || NOBODY_LOOKED), [address, hours]);
  if (!began) return null;
  return (
    <button type="button" className="costly" onClick={() => go('replay')}>
      <span>
        <b>You had ten costly minutes: {dateTime(began)}.</b> What would you do differently?
      </span>
      <i aria-hidden>↗</i>
    </button>
  );
}
