/** Notices a trade that came as a link (`taken.ts`). Every first page asks for this at once, and for the trade itself only when there is one. */
import { useEffect, useRef } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import { known } from './trail.ts';

const NOBODY = { is: 'known', value: null, at: 0 } as const;
/** No link, and nothing to wait for. */
export const NONE: Live<null> = { read: () => NOBODY, watch: () => () => {} };
/**
 * Opens it as soon as it is there, and forgets it once its page is closed or its order went out. Not when the whole product goes, because whoever
 * has to sign in first comes back to it.
 */
export function useArrives(plug: Plug, stands: boolean, open: () => void): void {
  const link = known(useLive<string | null>(plug.shared?.came ?? NONE)),
    was = useRef(false),
    show = useRef(open);
  show.current = open;
  useEffect(() => {
    if (link) show.current();
  }, [link]);
  useEffect(() => {
    if (was.current && !stands) plug.shared?.forget();
    was.current = stands;
  }, [stands, plug]);
}
