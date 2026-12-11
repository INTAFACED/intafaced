import { useCallback, useMemo, useState } from 'react';
import type { ApiResult } from '../../../shared/api';
import { useBackoffPoll } from '../../../shared/backoff-poll';
import { sameRefusal, share } from '../../../shared/same-answer';

export function usePolled<T>(load: (signal: AbortSignal) => Promise<ApiResult<T> | null>, key: string, everyMs: number) {
  const [state, setState] = useState<{ key: string; data: T | null; failure: Extract<ApiResult<T>, { ok: false }> | null }>({
    key,
    data: null,
    failure: null,
  });
  const [revision, setRevision] = useState(0);
  useBackoffPoll(
    JSON.stringify([key, everyMs, revision]),
    async (signal) => {
      try {
        const result = await load(signal);
        if (signal.aborted) return;
        setState((previous) => {
          const same = previous.key === key;
          const data =
            result === null
              ? null
              : result.ok
                ? same
                  ? (share(previous.data, result.data) as T)
                  : result.data
                : same
                  ? previous.data
                  : null;
          const failure = result === null || result.ok ? null : same && sameRefusal(previous.failure, result) ? previous.failure : result;
          return same && data === previous.data && failure === previous.failure ? previous : { key, data, failure };
        });
      } catch {
      }
    },
    () => everyMs,
  );
  const data = state.key === key ? state.data : null;
  const failure = state.key === key ? state.failure : null;
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return useMemo(() => ({ data, failure, reload }), [data, failure, reload]);
}
