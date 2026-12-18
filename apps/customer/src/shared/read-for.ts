import type { ApiResult } from './api';
import { useKept } from './kept';
import { useResource } from './resource';

export function useReadFor<T>(
  key: string | null,
  again: string,
  read: (signal: AbortSignal) => Promise<T>,
): { key: string; value: T } | null {
  const answer = useResource(
    async (signal): Promise<ApiResult<{ key: string; value: T } | null>> => ({
      ok: true,
      data: key === null ? null : { key, value: await read(signal) },
    }),
    `${key === null ? '-' : `+${key}`}|${again}`,
  );
  const kept = useKept(answer.resource.status === 'ready' ? answer.resource.data : null);
  return kept && kept.key === key ? kept : null;
}
