import { useMemo, useRef, useState } from 'react';
import { isServiceNotConnected, type ApiResult } from '../../shared/api';
import { useBackoffPoll } from '../../shared/backoff-poll';
import { keyOf } from '../../shared/resource-key';
import { useSession } from '../session';
import { venueApi, type VenueStatus } from './venue-api';

export type VenueMode =
  | { mode: 'off' }
  | { mode: 'checking'; retrying?: true }
  | { mode: 'on'; status: Exclude<VenueStatus, { enabled: false }>; reload: () => void; retrying?: true };

const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

const isTransient = (result: ApiResult<VenueStatus>): boolean =>
  !result.ok && result.reason === 'unreachable' && !isServiceNotConnected(result.code);

export function useVenueMode(skip = false): VenueMode {
  const { api, userId } = useSession();
  const venue = useMemo(() => venueApi(api), [api]);
  const [state, setState] = useState<{ key: string; read: string; status: VenueStatus | null; retrying?: true } | null>(null);
  const [revision, setRevision] = useState(0);
  const key = `${userId ?? ''}:${revision}`;
  const active = Boolean(userId) && !skip;
  const [asking, setAsking] = useState({ active, round: 0 });
  if (asking.active !== active) setAsking({ active, round: active ? asking.round + 1 : asking.round });
  const read = `${keyOf(venue)}:${key}:${asking.round}`;
  const answered = state !== null && state.read === read && !state.retrying;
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
      setState({ key, read, status: result.ok ? result.data : null });
    },
    () => RETRY_DELAYS_MS[Math.min(Math.max(misses.current.count - 1, 0), RETRY_DELAYS_MS.length - 1)]!,
  );
  if (!userId || skip) return { mode: 'off' };
  if (!state || state.key !== key) return revision > 0 && state?.status?.enabled ? onOf(state.status, setRevision) : { mode: 'checking' };
  if (state.retrying) return state.status?.enabled ? onOf(state.status, setRevision, true) : { mode: 'checking', retrying: true };
  if (!state.status || !state.status.enabled) return { mode: 'off' };
  return onOf(state.status, setRevision);
}

function customerVenueName(displayName: string): string {
  return displayName.replace(/^TEST\s+venue(?:\s*\(testnet\))?$/i, 'Hyperliquid').replace(/\bTEST\s+/g, '');
}

function onOf(
  status: Exclude<VenueStatus, { enabled: false }>,
  setRevision: (next: (n: number) => number) => void,
  retrying = false,
): VenueMode {
  const cleanStatus: Exclude<VenueStatus, { enabled: false }> =
    status.available && status.venue.displayName
      ? { ...status, venue: { ...status.venue, displayName: customerVenueName(status.venue.displayName) } }
      : status;
  return { mode: 'on', status: cleanStatus, reload: () => setRevision((n) => n + 1), ...(retrying ? { retrying: true as const } : {}) };
}
