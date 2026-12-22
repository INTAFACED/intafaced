import { useMemo, useRef, useState } from 'react';
import { isServiceNotConnected, type ApiResult } from '../../shared/api';
import { useBackoffPoll } from '../../shared/backoff-poll';
import { keyOf } from '../../shared/resource-key';
import { useSession } from '../session';
import { venueApi, type VenueStatus } from './venue-api';

export type VenueMode =
  | { mode: 'off'; unread?: true }
  | { mode: 'checking'; retrying?: true }
  | { mode: 'on'; status: Exclude<VenueStatus, { enabled: false }>; reload: () => void; retrying?: true };

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

const isShut = (status: VenueStatus | null): boolean => status !== null && status.enabled && !status.available;

const isTransient = (result: ApiResult<VenueStatus>): boolean =>
  !result.ok && (result.reason === 'unreachable' || result.status === 429) && !isServiceNotConnected(result.code);

const isAbsent = (result: ApiResult<VenueStatus>): boolean =>
  result.ok || result.reason === 'not_mounted' || result.reason === 'not_supported' || isServiceNotConnected(result.code);

export function useVenueMode(skip = false): VenueMode {
  const { api, userId } = useSession();
  const venue = useMemo(() => venueApi(api), [api]);
  const [state, setState] = useState<{ key: string; read: string; status: VenueStatus | null; retrying?: true; unread?: true } | null>(
    null,
  );
  const [revision, setRevision] = useState(0);
  const key = `${userId ?? ''}:${revision}`;
  const active = Boolean(userId) && !skip;
  const [asking, setAsking] = useState({ active, round: 0 });
  if (asking.active !== active) setAsking({ active, round: active ? asking.round + 1 : asking.round });
  const read = `${keyOf(venue)}:${key}:${asking.round}`;
  const answered = state !== null && state.read === read && !state.retrying && !isShut(state.status);
  const misses = useRef({ read, count: 0 });
  useBackoffPoll(
    active && !answered ? read : null,
    async (signal) => {
      const result = await venue.status(signal);
      if (signal.aborted) return;
      if (misses.current.read !== read) misses.current = { read, count: 0 };
      if (isTransient(result)) {
        if (misses.current.count === 0)
          setState((previous) =>
            revision > 0 && previous?.status?.enabled
              ? { key, read, status: previous.status, retrying: true }
              : { key, read, status: null, retrying: true },
          );
        misses.current.count += 1;
        return;
      }
      const status = result.ok ? result.data : null;
      if (isShut(status)) misses.current.count += 1;
      setState({ key, read, status, ...(isAbsent(result) ? {} : { unread: true as const }) });
    },
    () => RETRY_DELAYS_MS[Math.min(Math.max(misses.current.count - 1, 0), RETRY_DELAYS_MS.length - 1)]!,
  );
  if (!userId || skip) return { mode: 'off' };
  if (!state || state.key !== key) return revision > 0 && state?.status?.enabled ? onOf(state.status, setRevision) : { mode: 'checking' };
  if (state.retrying) return state.status?.enabled ? onOf(state.status, setRevision, true) : { mode: 'checking', retrying: true };
  if (!state.status || !state.status.enabled) return state.unread ? { mode: 'off', unread: true } : { mode: 'off' };
  return onOf(state.status, setRevision);
}

function onOf(
  status: Exclude<VenueStatus, { enabled: false }>,
  setRevision: (next: (n: number) => number) => void,
  retrying = false,
): VenueMode {
  return { mode: 'on', status, reload: () => setRevision((n) => n + 1), ...(retrying ? { retrying: true as const } : {}) };
}
