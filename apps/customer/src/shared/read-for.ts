import type { ApiResult } from './api';
import { useKept } from './kept';
import { useResource } from './resource';

/**
 * A read made for `key` (whose answer it is, such as the signed-in person and the try), read again without hiding when
 * only `again` changes (a renewed sign-in gives a new api client): the last answer for the same key stays on screen until
 * the new one lands, and an answer for another key is never shown. `null` reads nothing. A room reads this way instead
 * of tagging its own state with an owner inside an effect (garden/no-effect-in-product).
 */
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
