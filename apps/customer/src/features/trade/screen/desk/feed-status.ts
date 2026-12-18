import type { Loadable } from './deps';

export type StreamId = 'session' | 'book' | 'ticker' | 'orders' | 'balances';
export type StreamState = 'ok' | 'old' | 'down' | 'loading' | 'off';
export interface Stream {
  id: StreamId;
  state: StreamState;
  ageSeconds: number | null;
}
export type Overall = 'ok' | 'delayed' | 'problem';

const staleAfterMs = (intervalMs: number): number => intervalMs * 2 + 1_000;

export function streamOf(
  id: StreamId,
  load: Loadable<unknown>,
  args: {
    now: number;
    intervalMs: number;
    signedIn?: boolean;
    privateRead?: boolean;
    stampedAt?: number;
    stampStaleMs?: number;
  },
): Stream {
  if (args.privateRead && !args.signedIn) return { id, state: 'off', ageSeconds: null };
  if (load.status === 'loading' || load.status === 'empty') return { id, state: 'loading', ageSeconds: null };
  if (load.status === 'refused') return { id, state: load.code === 'auth.required' ? 'off' : 'down', ageSeconds: null };
  if (load.status === 'error') return { id, state: 'down', ageSeconds: null };
  const polled = Math.max(0, args.now - load.asOf);
  const stamped = args.stampedAt === undefined ? 0 : Math.max(0, args.now - args.stampedAt);
  const old = polled >= staleAfterMs(args.intervalMs) || (args.stampStaleMs !== undefined && stamped >= args.stampStaleMs);
  return { id, state: old ? 'old' : 'ok', ageSeconds: Math.floor(Math.max(polled, stamped) / 1000) };
}

export function overall(streams: readonly Stream[]): Overall {
  if (streams.some((stream) => stream.state === 'down')) return 'problem';
  if (streams.some((stream) => stream.state === 'old')) return 'delayed';
  return 'ok';
}
