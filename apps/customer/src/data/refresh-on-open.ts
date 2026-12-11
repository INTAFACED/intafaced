import { useEffect } from 'react';
import type { Poller } from './poll';

export function useRefreshOnOpen(env: { poller: Pick<Poller, 'refresh'> }, key: string | null): void {
  useEffect(() => {
    if (key !== null) env.poller.refresh(key);
  }, [env, key]);
}
