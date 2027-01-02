import { useMemo } from 'react';
import { keptOnce, type Stored } from '../../../base/kept.ts';
import type { Plug } from '../../../plug.ts';

/** What this browser knows of them before the shop has answered: a shop of their own, a shift in somebody's, or nothing. */
export type Before = '' | 'own' | 'works';
/** One for the whole page, so that the receipt beside a shop that was opened a moment ago knows of it too. Only the till for dollars remembers whose it is. */
export const useBefore = (plug: Plug, usd = true): Stored<Before> | undefined =>
  useMemo(() => {
    const { kept } = plug;
    return usd && kept ? keptOnce(plug, 'till-shop', () => kept<Before>('till-shop', '')) : undefined;
  }, [plug, usd]);
