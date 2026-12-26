/**
 * Remembers the latest replay window inspected for a public address during this session
 * so Home's entry under a read or copied account can show its exact date and 10-minute cost honestly.
 */
import type { Dec, Time } from '../../plug';

export interface RecentReplayInfo {
  readonly startMs: Time;
  readonly endMs: Time;
  readonly traderChangeBeforeFunding?: Dec;
}

const byAddress = new Map<string, RecentReplayInfo>();
const listeners = new Set<() => void>();

/** Home calls it the ten minutes that cost the most, so one trade's window, or one from a search that couldn't cover the whole account, isn't kept. */
export function rememberReplay(
  address: string | null | undefined,
  from: { readonly tradeScoped?: boolean; readonly partialSearch?: boolean },
  info: RecentReplayInfo,
): void {
  if (!address || from.tradeScoped || from.partialSearch) return;
  const key = address.toLowerCase();
  const prev = byAddress.get(key);
  byAddress.set(key, {
    startMs: info.startMs,
    endMs: info.endMs,
    ...(info.traderChangeBeforeFunding !== undefined
      ? { traderChangeBeforeFunding: info.traderChangeBeforeFunding }
      : prev?.startMs === info.startMs && prev.traderChangeBeforeFunding !== undefined
        ? { traderChangeBeforeFunding: prev.traderChangeBeforeFunding }
        : {}),
  });
  for (const fn of listeners) fn();
}

export function recentReplay(address: string | null | undefined): RecentReplayInfo | null {
  if (!address) return null;
  return byAddress.get(address.toLowerCase()) ?? null;
}

export function watchRecentReplay(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
