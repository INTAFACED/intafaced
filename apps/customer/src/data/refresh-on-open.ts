/**
 * A polled value read fresh when a screen opens (garden/no-effect-in-product): the poller may hold a value another screen
 * read a while ago, so a screen that must not show a stale one asks for a new read of `key` once it is on screen, and
 * again whenever the key or the client changes. `null` asks for nothing.
 */
import { useEffect } from 'react';
import type { Poller } from './poll';

export function useRefreshOnOpen(env: { poller: Pick<Poller, 'refresh'> }, key: string | null): void {
  useEffect(() => {
    if (key !== null) env.poller.refresh(key);
  }, [env, key]);
}
