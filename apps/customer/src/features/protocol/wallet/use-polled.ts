import { useCallback, useMemo, useState } from 'react';
import type { ApiResult } from '../../../shared/api';
import { useBackoffPoll } from '../../../shared/backoff-poll';
import { sameRefusal, share } from '../../../shared/same-answer';

/**
 * Reads `load` now and every `everyMs` while mounted, keeping the last good answer on screen between reads (a list that
 * blinks empty on every refresh would make its counts jump). `failure` is the last read's refusal, cleared by a good one.
 * A load that answers null means there is nothing to read yet (no wallet), and clears the data. The reply and its `reload`
 * stay the same object until a read changes them, so a caller may memo on the reply itself: an answer that reads the same as
 * the last is not set again, and its unchanged parts keep their identity.
 */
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
        /* a read that threw is tried again on the next tick */
      }
    },
    () => everyMs,
  );
  const data = state.key === key ? state.data : null;
  const failure = state.key === key ? state.failure : null;
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return useMemo(() => ({ data, failure, reload }), [data, failure, reload]);
}
