import { useCallback, useState } from 'react';
import { useSession } from '../../features/session/session';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { categoryPrefs, setCategoryPref, type CategoryChannel, type CategoryId, type CategoryPrefRow } from './notify-api';

export type CategoryLoad = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; rows: CategoryPrefRow[] };

export type CategoryWrite = 'saved' | 'locked' | 'failed';

/** Replace the rows the service returned for a write; a cell the service did not return keeps what it had. */
export function mergeRows(current: readonly CategoryPrefRow[], returned: readonly CategoryPrefRow[]): CategoryPrefRow[] {
  return current.map((row) => returned.find((next) => next.category === row.category && next.channel === row.channel) ?? row);
}

/** Read the category-by-channel preferences and write one cell at a time; the service's answer replaces what is shown. */
export function useCategoryPrefs() {
  const { api, userId } = useSession();
  const { resource, reload: readAgain } = useResource<CategoryPrefRow[]>(
    userId ? (signal) => categoryPrefs(api, signal) : held,
    `notify-category-prefs:${keyOf(api, userId)}`,
  );
  const [load, setLoad] = useState<CategoryLoad>({ status: 'loading' });
  // Each answer the read gives is shown once it lands; a write's answer changes it in place until the next read lands. A new
  // session reads again and keeps what is on screen until then.
  const answer = resource.status === 'loading' ? null : resource;
  const [shown, setShown] = useState(answer);
  if (answer !== shown) {
    setShown(answer);
    if (answer) setLoad(answer.status === 'ready' ? { status: 'ready', rows: answer.data } : { status: 'failed' });
  }
  const reload = useCallback(() => {
    setLoad({ status: 'loading' });
    readAgain();
  }, [readAgain]);
  const set = useCallback(
    async (category: CategoryId, channel: CategoryChannel, enabled: boolean): Promise<CategoryWrite> => {
      const result = await setCategoryPref(api, { category, channel, enabled });
      if (!result.ok) return 'failed';
      setLoad((current) => (current.status === 'ready' ? { status: 'ready', rows: mergeRows(current.rows, result.data.rows) } : current));
      return result.data.locked ? 'locked' : 'saved';
    },
    [api],
  );
  return { load, reload, set };
}
