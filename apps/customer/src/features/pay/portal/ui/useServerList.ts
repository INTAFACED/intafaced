import { useCursorList } from '../hooks';
import type { ApiResult } from '../../../../shared/api';
import { pagedResult } from './page';

export function useServerList<T, F extends Record<string, string>>(
  read: (
    filters: F,
    cursor: string | undefined,
    signal: AbortSignal,
  ) => Promise<ApiResult<T[] | { items: T[]; nextCursor?: string | null }>>,
  filters: F,
  identity: (item: T) => string,
) {
  const key = JSON.stringify(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)));
  return useCursorList<T>(async (cursor, signal) => pagedResult(await read(filters, cursor, signal)), key, identity);
}
