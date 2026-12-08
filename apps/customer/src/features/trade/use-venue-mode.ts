import { useMemo, useRef, useState } from 'react';
import { isServiceNotConnected, type ApiResult } from '../../shared/api';
import { useBackoffPoll } from '../../shared/backoff-poll';
import { keyOf } from '../../shared/resource-key';
import { useSession } from '../session';
import { venueApi, type VenueStatus } from './venue-api';

/**
 * Venue mode (B1): the desks trade on the customer's own venue account only when svc-trade's `/api/v1/venue/status` says
 * the user-venue door is on. Anything else (off, signed out, a route that is not there, an unwired service, an answer
 * that does not parse) settles to `off`: today's own-book desks and risk controls. On a transient unreachable failure
 * (timeout or 5xx, excluding `edge.upstream_unwired`), the hook retries over a back-off schedule (1 s, 2 s, 4 s, 8 s, 15 s,
 * then every 15 s for as long as the failure lasts) and stays `checking`, marked `retrying`, so a slow read never opens a
 * house desk and the desk opens the moment the service answers, with no reload. Across a `reload()` from `on`,
 * it stays `on` on its last status while retrying, marked `retrying` so the room says it is reconnecting
 * (`VenueReconnecting`). `skip` asks nothing and answers `off`.
 */
export type VenueMode =
  | { mode: 'off' }
  | { mode: 'checking'; retrying?: true }
  | { mode: 'on'; status: Exclude<VenueStatus, { enabled: false }>; reload: () => void; retrying?: true };

/** Back-off between retries of a transient `unreachable` status read (timeout or 5xx); the last delay repeats. */
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

const isTransient = (result: ApiResult<VenueStatus>): boolean =>
  !result.ok && result.reason === 'unreachable' && !isServiceNotConnected(result.code);

export function useVenueMode(skip = false): VenueMode {
  const { api, userId } = useSession();
  const venue = useMemo(() => venueApi(api), [api]);
  const [state, setState] = useState<{ key: string; read: string; status: VenueStatus | null; retrying?: true } | null>(null);
  const [revision, setRevision] = useState(0);
  const key = `${userId ?? ''}:${revision}`;
  // The status is read again for each key, each api client (a renewed sign-in) and each time asking turns back on; the
  // read stops once it is answered.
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

function onOf(
  status: Exclude<VenueStatus, { enabled: false }>,
  setRevision: (next: (n: number) => number) => void,
  retrying = false,
): VenueMode {
  return { mode: 'on', status, reload: () => setRevision((n) => n + 1), ...(retrying ? { retrying: true as const } : {}) };
}
