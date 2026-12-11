import type { VenueAccountSummary, VenueLeverage, VenueMarket } from '../venue-api';

/**
 * Why a switch of the venue account to cross can't start, or null when the precheck lists nothing blocking
 * (J-derivatives-25 #5 #6): `mode_unknown` when the venue reports no margin mode for the account, `already` when it
 * reports cross, `tiers_unpublished` when it publishes no cross maintenance tiers (absent or `known: false`). Every input
 * is the venue's own report; nothing here stands in for a figure it doesn't give.
 */
export function crossSwitchRefusal(
  summary: Pick<VenueAccountSummary, 'marginMode' | 'crossTiers'>,
): 'mode_unknown' | 'already' | 'tiers_unpublished' | null {
  if (summary.marginMode === undefined) return 'mode_unknown';
  if (summary.marginMode === 'cross') return 'already';
  if (!summary.crossTiers?.known) return 'tiers_unpublished';
  return null;
}

/** 1× leverage in basis points of 1x: the setting a market with none of the person's own is switched to cross at. */
const ONE_TIMES_BPS = 10_000;

/** One market the switch to cross sets, by one signed `update_leverage` (J-derivatives-25 #6). */
export interface CrossTarget {
  readonly symbol: string;
  readonly leverageBps: number;
}

/**
 * The markets a switch of the account to cross sets (J-derivatives-25 #6): each perpetual the venue offers in cross that
 * the account doesn't already hold in cross, at the person's own leverage on it as the venue reports it, or 1× where the
 * venue holds none for them (the lowest, our choice: the switch never raises anyone's leverage). A market the venue offers
 * only isolated is left as it is. Empty: the venue offers cross on no market, and the switch is refused.
 */
export function crossTargets(
  markets: readonly Pick<VenueMarket, 'symbol' | 'kind' | 'marginModes'>[],
  settings: ReadonlyMap<string, Pick<VenueLeverage, 'leverageBps' | 'marginMode'> | null>,
): CrossTarget[] {
  return markets
    .filter((m) => m.kind === 'perpetual' && m.marginModes.includes('cross'))
    .filter((m) => settings.get(m.symbol)?.marginMode !== 'cross')
    .map((m) => ({ symbol: m.symbol, leverageBps: settings.get(m.symbol)?.leverageBps ?? ONE_TIMES_BPS }));
}

/** How long the switch's precheck waits for the venue's markets and the person's settings, together, before refusing. */
export const CROSS_READ_DEADLINE_MS = 15_000;

type Read<T> = { ok: true; data: { value: T } } | { ok: false; message: string };

/** The venue's reads the switch's precheck needs, as `venueApi` gives them. */
export interface CrossReads {
  markets(signal?: AbortSignal, venueId?: string): Promise<Read<readonly Pick<VenueMarket, 'symbol' | 'kind' | 'marginModes'>[]>>;
  leverage(
    owner: string,
    symbol: string,
    signal?: AbortSignal,
    venueId?: string,
  ): Promise<Read<Pick<VenueLeverage, 'leverageBps' | 'marginMode'> | null>>;
}

/** What the precheck read: the markets the switch sets, a refusal with its detail, or stopped by the page (nothing to show). */
export type CrossPlan = { at: 'ready'; targets: CrossTarget[] } | { at: 'failed'; detail: string } | { at: 'stopped' };

/**
 * Reads what a switch to cross sets (J-derivatives-25 #6): the venue's markets, then the person's own setting on
 * each perpetual it offers in cross, all at once, under one signal with one deadline. A venue still silent when the
 * deadline passes is refused with `timedOut`, and every read still open is stopped; a read the venue refuses is refused
 * in its own words. Stopped by the caller's `signal` first (the person picked again or closed the panel): `stopped`.
 */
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
  // Settles the moment the signal stops, whatever a read does with it.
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
