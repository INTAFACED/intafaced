import { useCallback, useMemo, useState } from 'react';
import { useReadFor } from '../../../../shared/read-for';
import { keyOf } from '../../../../shared/resource-key';
import { classifyFailure } from '../../../../data/poll';
import { createToolApi, useSession } from '../buy/deps';
import type { ConvertHistoryRow } from '../../tool-api';
import { RECENT_SHOWN, recentRows, recentWindow } from './recent';

const MAX_PAGES = 5;

type Read =
  | { status: 'loading' }
  | { status: 'ready'; rows: ConvertHistoryRow[]; more: boolean }
  | { status: 'refused'; code: string }
  | { status: 'error' };
export type RecentState = Exclude<Read, { status: 'error' }> | { status: 'error'; retry: () => void };

export function useRecentConversions(): RecentState {
  const { api } = useSession();
  const tools = useMemo(() => createToolApi(api), [api]);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const read = useReadFor<Read>(String(attempt), keyOf(tools), async (signal) => {
    const window = recentWindow(Date.now());
    const rows: ConvertHistoryRow[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = await tools.convertList({ ...window, ...(cursor ? { cursor } : {}) }, signal);
      if (signal.aborted) return { status: 'loading' };
      if (!result.ok) {
        const failure = classifyFailure(result);
        return failure.kind === 'refused' ? { status: 'refused', code: failure.code } : { status: 'error' };
      }
      rows.push(...recentRows(result.data.rows));
      cursor = result.data.nextCursor ?? undefined;
      if (!cursor || rows.length >= RECENT_SHOWN) break;
    }
    return { status: 'ready', rows: rows.slice(0, RECENT_SHOWN), more: cursor !== undefined && rows.length < RECENT_SHOWN };
  });
  const state: Read = read?.value ?? { status: 'loading' };
  return state.status === 'error' ? { status: 'error', retry } : state;
}
