/** What a form says once the price it needs has stayed away for longer than anybody should wonder about. */
import { useEffect, useState, type JSX, type ReactNode } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { useAge } from '../../base/prices.ts';
import { usePart } from '../../base/use-live.ts';
import type { MarketId } from '../../plug.ts';
import { usePlug } from './kit.tsx';

/** So long a button waits for a price without a word about it. */
export const LONG_MS = 10_000;
/** `on` for longer than that. */
export function useLong(on: boolean): boolean {
  const [long, set] = useState(false);
  useEffect(() => {
    set(false);
    if (!on) return;
    const t = setTimeout(() => set(true), LONG_MS);
    return () => clearTimeout(t);
  }, [on]);
  return long;
}
const ANY = (): boolean => true;
const useAway = (market: MarketId | null | undefined): { long: boolean; at: number | null } => {
  const plug = usePlug(),
    now = usePart(market ? plug.quote(market) : NOT_YET, ANY);
  return { long: useLong(!!market && now.is !== 'known'), at: 'at' in now ? now.at : null };
};
/** The words of a button that needs a price of now. It stays pressable: the review behind it waits for the price and goes on by itself. */
export function Fresh({ market, children }: { market: MarketId | null | undefined; children: ReactNode }): JSX.Element {
  return <>{useAway(market).long ? 'Needs a fresh price' : children}</>;
}
/** "now" beside a price, and the time it is of whenever that price isn't of now. */
export function Now({ market, live = 'now' }: { market: MarketId; live?: string }): JSX.Element | null {
  const age = useAge(usePlug().quote(market));
  if (age?.at) return <>{`${live ? '' : ' '}at ${age.at}`}</>;
  return live ? <>{live}</> : null;
}
