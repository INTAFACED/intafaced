/** Orders that wait for the market: which ones somebody has. What they look like comes with the first one (`row.tsx`). */
import { still } from '../../../base/still';
import { isReady } from '../../../base/wait-lines';
import { useMemo, type ComponentProps } from 'react';
import type { Live } from '../../../plug';
import type { Wait } from '../../../plug/waits';
import { later } from '../../columns/later';
import { base, useFeed, usePlug, val } from '../core';

const none: Live<readonly Wait[]> = still({ is: 'known', value: [], at: 0 });

/** Those that still wait or are ready, the ready ones first. */
export function useWaits() {
  const all = val(useFeed(usePlug().waits ?? none));
  return useMemo(
    () => (all ?? []).filter((w) => w.state !== 'over').sort((a, b) => +(b.state === 'ready') - +(a.state === 'ready') || b.at - a.at),
    [all],
  );
}

const Row = later<ComponentProps<typeof import('./row').WaitRow>>(() => import('./row').then((m) => m.WaitRow));
/** Its row. Until that is here, or if it never comes, the same in words: an order that waits is never missing from the list. */
export function WaitRow({ wait }: { wait: Wait }) {
  const { is: Drawn } = Row.useWay(true);
  return Drawn ? (
    <Drawn wait={wait} />
  ) : (
    <tr className="waitRow">
      <td>
        <b>{base(wait.market)}</b>
      </td>
      <td colSpan={8}>
        {wait.words}: {wait.act}
      </td>
    </tr>
  );
}

/** The first one that has happened. */
export function useReady() {
  const all = useWaits(),
    first = all.find(isReady);
  return { first, more: all.filter(isReady).length - 1 };
}
export const Ready = later<ComponentProps<typeof import('./row').Ready>>(() => import('./row').then((m) => m.Ready));
/** Both, here before the press (`base/way-out.ts`). */
export const waitsHere = (): Promise<unknown> => Promise.all([Row.prefetch(), Ready.prefetch()]);
