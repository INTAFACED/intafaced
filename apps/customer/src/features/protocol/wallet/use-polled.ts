import { createContext, createElement, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { documentVisibility } from '../../../data/poll';
import type { ApiResult } from '../../../shared/api';
import { useBackoffPoll } from '../../../shared/backoff-poll';
import { sameRefusal, share } from '../../../shared/same-answer';

export type PolledOverride = <T>(
  load: (signal: AbortSignal) => Promise<ApiResult<T> | null>,
  key: string,
  everyMs: number,
) => { data: T | null; failure: Extract<ApiResult<T>, { ok: false }> | null; reload: () => void };

const PolledOverrideContext = createContext<PolledOverride | null>(null);

export function TestPolledProvider({ value, children }: { value: PolledOverride; children: ReactNode }) {
  return createElement(PolledOverrideContext.Provider, { value }, children);
}

const page = documentVisibility();
const always = () => true;
const noSubscription = () => () => undefined;

export function usePolled<T>(
  load: (signal: AbortSignal) => Promise<ApiResult<T> | null>,
  key: string,
  everyMs: number,
  when: 'always' | 'foreground' = 'always',
) {
  const visible = useSyncExternalStore(
    when === 'foreground' ? page.subscribe : noSubscription,
    when === 'foreground' ? page.isVisible : always,
    always,
  );
  const override = useContext(PolledOverrideContext);
  const [state, setState] = useState<{ key: string; data: T | null; failure: Extract<ApiResult<T>, { ok: false }> | null }>({
    key,
    data: null,
    failure: null,
  });
  const [revision, setRevision] = useState(0);
  useBackoffPoll(
    override || !visible ? null : JSON.stringify([key, everyMs, revision]),
    async (signal) => {
      if (override) return;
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
      } catch {}
    },
    () => everyMs,
  );
  const data = state.key === key ? state.data : null;
  const failure = state.key === key ? state.failure : null;
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const live = useMemo(() => ({ data, failure, reload }), [data, failure, reload]);
  if (override) return override(load, key, everyMs);
  return live;
}
