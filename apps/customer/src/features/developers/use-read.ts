import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';

export type Read<T> = { status: 'loading' } | { status: 'failed'; code?: string } | { status: 'ready'; data: T };

export function useRead<T>(
  run: (signal: AbortSignal) => Promise<ApiResult<T>>,
  deps: readonly unknown[],
): { read: Read<T>; reload: () => void } {
  const { resource, reload } = useResource(run, `developers-read:${keyOf(...deps)}`);
  const read: Read<T> =
    resource.status === 'loading'
      ? resource
      : resource.status === 'ready'
        ? resource
        : { status: 'failed', ...(resource.failure.code ? { code: resource.failure.code } : {}) };
  return { read, reload };
}
