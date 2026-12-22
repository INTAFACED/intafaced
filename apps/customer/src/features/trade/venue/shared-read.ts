import { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { attachRead, clockOf, readSnapshot, type LiveRead, type Load, type SharedRead } from './venue-reads';

export { READ_STALE, reloadAllVenueReads, reloadVenueReads, setLiveMarketForTests, type LiveRead, type SharedRead } from './venue-reads';

export type VenueReadOverride = (load: Load<unknown>, key: string) => SharedRead<unknown>;
export const VenueReadContext = createContext<VenueReadOverride | null>(null);

export function useVenueRead<T>(load: Load<T>, key: string | null, everyMs: number, live?: LiveRead<T>, retryMs = everyMs): SharedRead<T> {
  const override = useContext(VenueReadContext);
  const activeKey = override ? null : key;
  const latest = useRef({ load: load as Load<unknown>, everyMs, retryMs, live: live as LiveRead<unknown> | undefined });
  latest.current = { load: load as Load<unknown>, everyMs, retryMs, live: live as LiveRead<unknown> | undefined };
  const subscribe = useCallback(
    (listener: () => void) => (activeKey === null ? () => undefined : attachRead(activeKey, latest, listener)),
    [activeKey],
  );
  const snapshot = useCallback(() => readSnapshot(activeKey) as SharedRead<T>, [activeKey]);
  const liveResult = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (override && key !== null ? override(load as Load<unknown>, key) : liveResult) as SharedRead<T>;
}

export function useFreshAsOf(answer: { asOf: string } | null | undefined): string | null {
  return useClock(answer, (iso) => iso);
}

export function useFreshStep(answer: { asOf: string } | null | undefined, stepMs: number): number | null {
  return useClock(answer, (iso) => Math.floor(Date.parse(iso) / stepMs) * stepMs);
}

function useClock<V>(answer: { asOf: string } | null | undefined, pick: (iso: string) => V): V | null {
  const clock = useMemo(() => clockOf(answer), [answer]);
  const now = () => {
    const at = clock.asOf();
    return at === null ? null : pick(at);
  };
  return useSyncExternalStore(clock.watch, now, now);
}
