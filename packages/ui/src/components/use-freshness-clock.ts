'use client';

import * as React from 'react';
import { type AsOf, freshnessOf, msUntilFreshnessChange } from './freshness.js';

const MAX_WAIT_MS = 60_000;

export interface UseFreshnessClockOptions {
  asOf: AsOf;
  now?: number;
  staleAfterMs: number | null | undefined;
  refused?: boolean;
  enabled?: boolean;
}

export function useFreshnessClock({ asOf, now, staleAfterMs, refused, enabled = true }: UseFreshnessClockOptions): number {
  const [clock, setClock] = React.useState(() => Date.now());
  const signature = `${String(asOf)}|${String(staleAfterMs)}|${String(refused)}`;
  const [seen, setSeen] = React.useState(signature);
  if (seen !== signature) {
    setSeen(signature);
    setClock(Date.now());
  }

  const owned = now == null;
  React.useEffect(() => {
    if (!owned || !enabled) return;
    const input = { asOf, staleAfterMs, refused };
    const t = Date.now();
    if (freshnessOf({ ...input, now: t }) !== freshnessOf({ ...input, now: clock })) {
      setClock(t);
      return;
    }
    const wait = msUntilFreshnessChange({ ...input, now: t });
    if (wait == null) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.min(Math.max(wait, 1), MAX_WAIT_MS));
    return () => clearTimeout(timer);
  }, [owned, enabled, asOf, staleAfterMs, refused, clock]);

  return owned ? clock : now;
}
