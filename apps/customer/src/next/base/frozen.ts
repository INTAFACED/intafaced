/** Whether somebody's account is frozen, for every place that says so. It is asked for only once the page stands. */
import { useCallback, useEffect, useState } from 'react';
import type { Plug } from '../plug.ts';
import { freeMoments } from './free.ts';
import { NOT_YET } from './known.ts';
import { usePart } from './use-live.ts';

/** Our service places nothing new for a frozen account, and allows no browser to trade. */
export const FROZEN_NEW = 'Your account is frozen, so no new order can be sent. You can open it again in your account.',
  FROZEN_HERE = 'Your account is frozen, so trading can’t be allowed in this browser. You can open it again in your account.',
  FROZEN_LIMIT = 'Your account is frozen, so a trade closes only at the market.';

/** Without an answer about the account the signs are asked for all the same after this long, however busy the page is. */
const STANDS_MS = 3_000;
/** Where a page has stood once, a sign that is drawn anew, as in the next room, waits for nothing. */
const stood = new WeakSet<Plug>();

/** True once the page stands: what the signs at the name ask would otherwise go out among the questions its first figures wait for. */
export function useStands(plug: Plug): boolean {
  const [here, set] = useState<Plug | null>(null),
    may = here === plug || stood.has(plug),
    account = usePart(may ? NOT_YET : plug.account, () => null).is,
    positions = usePart(may ? NOT_YET : plug.positions, () => null).is,
    read = account !== 'loading' && positions !== 'loading';
  const go = useCallback((): void => {
    stood.add(plug);
    set(plug);
  }, [plug]);
  useEffect(() => {
    if (may) return;
    const late = setTimeout(go, STANDS_MS);
    return () => clearTimeout(late);
  }, [may, go]);
  useEffect(() => {
    if (may || !read) return;
    const over = new AbortController();
    void freeMoments(over.signal)().then(() => {
      if (!over.signal.aborted) go();
    });
    return () => over.abort();
  }, [may, read, go]);
  return may;
}

/** True while it is known to be frozen. Nobody knows yet, or nobody could say: false, and our service still refuses what a frozen account can't do. */
export function useFrozen(plug: Plug): boolean {
  const stands = useStands(plug),
    is = usePart(stands && plug.person ? plug.person.standing : NOT_YET, (s) => s.is === 'frozen');
  return 'value' in is && is.value;
}

/** The same for the first figure of a room about paying, which waits for it: null until somebody has said, since a freeze makes that figure nothing. */
export function useFreeze(plug: Plug): boolean | null {
  const person = plug.person,
    is = usePart(person?.standing ?? NOT_YET, (s) => s.is === 'frozen');
  return person && is.is === 'loading' ? null : 'value' in is && is.value;
}
