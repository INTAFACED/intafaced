// A read that refreshes itself and remembers when it last succeeded, so a screen can show a freshness chip and keep
// old rows on screen (marked) while a refresh is under way or has failed.
import { useCallback, useState } from 'react';
import type { ApiResult } from '../../../../shared/api';
import { useTimeout } from '../../../../shared/outside';
import { useResource } from '../../../../shared/resource';
import type { Failure } from './guard';

export type Live<T> = {
  status: 'loading' | 'ready' | 'error';
  data: T | null;
  asOf: number | null;
  failure: Failure | null;
  refreshing: boolean;
  reload: () => void;
};

type Answer<T> = { result: ApiResult<T>; at: number };
type Shown<T> = { key: string; answer: Answer<T> | null; data: T | null; asOf: number | null; failure: Failure | null; settled: boolean };

const fresh = <T>(key: string): Shown<T> => ({ key, answer: null, data: null, asOf: null, failure: null, settled: false });

export function useLive<T>(load: (signal: AbortSignal) => Promise<ApiResult<T>>, key: string, intervalMs: number | null): Live<T> {
  // No room renders before the boot refresh has answered (App, issue 8658), so the first read already carries the session's
  // token; a read sent without one drew UNAUTHORIZED until the next refresh (issue 7355).
  // Each read is one revision of the key: a reload, the next poll, or a new cadence (which reads at once).
  const [revision, setRevision] = useState(0);
  const readKey = `${key}\u0000${revision}\u0000${intervalMs}`;
  const read = useResource(
    async (signal): Promise<ApiResult<Answer<T>>> => ({ ok: true, data: { result: await load(signal), at: Date.now() } }),
    readKey,
  );
  const answer = read.resource.status === 'ready' ? read.resource.data : null;

  // A new key is a different read, so its old rows go; a reload of the same key keeps them on screen while it runs.
  const [shown, setShown] = useState<Shown<T>>(() => fresh(key));
  let next = shown.key === key ? shown : fresh<T>(key);
  if (answer && answer !== next.answer)
    next = answer.result.ok
      ? { key, answer, data: answer.result.data, asOf: answer.at, failure: null, settled: true }
      : { ...next, answer, failure: answer.result, settled: true };
  if (next !== shown) setShown(next);

  // The next poll is due `intervalMs` after this read answered.
  useTimeout(() => setRevision((value) => value + 1), answer && intervalMs !== null ? intervalMs : null, readKey);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const status = !next.settled ? 'loading' : next.data === null && next.failure ? 'error' : 'ready';
  return { status, data: next.data, asOf: next.asOf, failure: next.failure, refreshing: answer === null, reload };
}
