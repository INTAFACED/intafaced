import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { useScanWatch } from './scan-watch';
/** The observer lives beside Search, but its code belongs to the lazy command bundle. */
export function useWatchSession() {
  const [observer, mount] = useState<ReactNode>(null);
  const handle = useRef<ReturnType<typeof useScanWatch> | null>(null);
  const alerts = useMemo(() => ({ mount, handle }), []);
  return { observer, alerts };
}
export type WatchSession = ReturnType<typeof useWatchSession>['alerts'];
