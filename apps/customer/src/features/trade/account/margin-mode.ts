import type { VenueAccountSummary, VenueLeverage, VenueMarket } from '../venue-api';

export function crossSwitchRefusal(
  summary: Pick<VenueAccountSummary, 'marginMode' | 'crossTiers'>,
): 'mode_unknown' | 'already' | 'tiers_unpublished' | null {
  if (summary.marginMode === undefined) return 'mode_unknown';
  if (summary.marginMode === 'cross') return 'already';
  if (!summary.crossTiers?.known) return 'tiers_unpublished';
  return null;
}

const ONE_TIMES_BPS = 10_000;

export interface CrossTarget {
  readonly symbol: string;
  readonly leverageBps: number;
}

export function crossTargets(
  markets: readonly Pick<VenueMarket, 'symbol' | 'kind' | 'marginModes'>[],
  settings: ReadonlyMap<string, Pick<VenueLeverage, 'leverageBps' | 'marginMode'> | null>,
): CrossTarget[] {
  return markets
    .filter((m) => m.kind === 'perpetual' && m.marginModes.includes('cross'))
    .filter((m) => settings.get(m.symbol)?.marginMode !== 'cross')
    .map((m) => ({ symbol: m.symbol, leverageBps: settings.get(m.symbol)?.leverageBps ?? ONE_TIMES_BPS }));
}

export const CROSS_READ_DEADLINE_MS = 15_000;

type Read<T> = { ok: true; data: { value: T } } | { ok: false; message: string };

export interface CrossReads {
  markets(signal?: AbortSignal, venueId?: string): Promise<Read<readonly Pick<VenueMarket, 'symbol' | 'kind' | 'marginModes'>[]>>;
  leverage(
    owner: string,
    symbol: string,
    signal?: AbortSignal,
    venueId?: string,
  ): Promise<Read<Pick<VenueLeverage, 'leverageBps' | 'marginMode'> | null>>;
}

export type CrossPlan = { at: 'ready'; targets: CrossTarget[] } | { at: 'failed'; detail: string } | { at: 'stopped' };

export async function readCrossPlan(
  reads: CrossReads,
  q: { owner: string; venueId?: string; deadlineMs: number; timedOut: string; signal?: AbortSignal },
): Promise<CrossPlan> {
  const stop = new AbortController();
  const signal = stop.signal;
  const timer = setTimeout(() => stop.abort(), q.deadlineMs);
  const byCaller = () => stop.abort();
  if (q.signal?.aborted) stop.abort();
  q.signal?.addEventListener('abort', byCaller, { once: true });
  const stopped = new Promise<'stopped'>((resolve) => signal.addEventListener('abort', () => resolve('stopped'), { once: true }));
  const outcome = (): CrossPlan => (q.signal?.aborted ? { at: 'stopped' } : { at: 'failed', detail: q.timedOut });
  try {
    const markets = await Promise.race([reads.markets(signal, q.venueId), stopped]);
    if (markets === 'stopped' || signal.aborted) return outcome();
    if (!markets.ok) return { at: 'failed', detail: markets.message };
    const offered = markets.data.value.filter((m) => m.kind === 'perpetual' && m.marginModes.includes('cross'));
    const settings = await Promise.race([
      Promise.all(offered.map(async (m) => [m.symbol, await reads.leverage(q.owner, m.symbol, signal, q.venueId)] as const)),
      stopped,
    ]);
    if (settings === 'stopped' || signal.aborted) return outcome();
    const refused = settings.find(([, read]) => !read.ok)?.[1];
    if (refused && !refused.ok) return { at: 'failed', detail: refused.message };
    const known = new Map(settings.map(([symbol, read]) => [symbol, read.ok ? read.data.value : null]));
    return { at: 'ready', targets: crossTargets(offered, known) };
  } finally {
    clearTimeout(timer);
    q.signal?.removeEventListener('abort', byCaller);
    stop.abort();
  }
}
