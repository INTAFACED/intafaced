import { useMemo, useRef } from 'react';
import { constantSource, type Source } from '../../../../data/source';
import type { Fetcher } from '../../../../data/poll';
import { useDataEnv, useSource, type Loadable } from './ui';
import { createRoomApi, type RoomApi } from './api';
import { useSession } from './ui';

export const ROOM_INTERVALS = {
  policy: 60_000,
  markets: 300_000,
  deskStatus: 30_000,
  progress: 10_000,
  quote: 5_000,
} as const;

export const STALE_AFTER_MS = 45_000;

const SIGNED_OUT: Loadable<never> = { status: 'refused', code: 'auth.required' };
const OFF: Loadable<never> = { status: 'empty' };

export function useRoomApi(): RoomApi {
  const { api } = useSession();
  return useMemo(() => createRoomApi(api), [api]);
}

export function usePublicRead<T>(
  key: string,
  load: (signal: AbortSignal) => ReturnType<Fetcher<T>>,
  intervalMs: number,
  enabled = true,
): Loadable<T> {
  const env = useDataEnv();
  const latest = useRef(load);
  latest.current = load;
  const source = useMemo<Source<T>>(
    () => (enabled ? env.poller.source<T>(key, (signal) => latest.current(signal), { intervalMs }) : (constantSource(OFF) as Source<T>)),
    [env, key, intervalMs, enabled],
  );
  return useSource(source);
}

export function usePrivateRead<T>(
  key: string,
  load: (signal: AbortSignal) => ReturnType<Fetcher<T>>,
  intervalMs: number,
  enabled = true,
): Loadable<T> {
  const env = useDataEnv();
  const latest = useRef(load);
  latest.current = load;
  const source = useMemo<Source<T>>(() => {
    if (!env.userId) return constantSource(SIGNED_OUT) as Source<T>;
    if (!enabled) return constantSource(OFF) as Source<T>;
    return env.poller.source<T>(`${key}:${env.userId}`, (signal) => latest.current(signal), { intervalMs });
  }, [env, key, intervalMs, enabled]);
  return useSource(source);
}

export { useNow } from '../../../../shared/outside';

export function asOfOf(value: Loadable<unknown>): number | null {
  return value.status === 'ready' ? value.asOf : null;
}
