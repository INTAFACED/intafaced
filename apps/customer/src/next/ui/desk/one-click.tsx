/**
 * One-click trading on perpetuals: off until the person switches it on, kept for the account that stands here, in this browser. While it is on, one press on
 * the ticket's key, on a row of the order book or on the key beside a price in the chart sends what `base/at-once-asks.ts` allows. Everything of that order
 * comes from the one ticket of its market, and stands beside the key before the press. The desk itself only looks whether it is on. All the rest
 * (`one-click-go.tsx`) is fetched then, and until it is here every order opens its review.
 */
import { useEffect, useRef, useSyncExternalStore, type ComponentProps, type FunctionComponent } from 'react';
import type { Market } from '../../plug';
import { usePlug, useStored } from './core';
import type { Plan } from './parts/plan';

type Go = typeof import('./one-click-go');
let go: Go | null = null,
  coming: Promise<void> | null = null;
const heard = new Set<() => void>(),
  read = () => go,
  useGo = () => useSyncExternalStore((run) => (heard.add(run), () => void heard.delete(run)), read);
/** Files that didn't come are asked for again. */
export const bringOneClick = (): Promise<void> =>
  (coming ??= import('./one-click-go').then(
    (it) => {
      go = it;
      heard.forEach((run) => run());
    },
    () => void setTimeout(() => ((coming = null), void bringOneClick()), 5_000),
  ));

/** For the ticket: its key, and the line over it. Null: its key opens the review. */
export function useOnePress(m: Market, t: Plan) {
  const p = usePlug(),
    [on] = useStored<string | null>('one-click', null),
    ticket = useRef(null),
    it = useGo();
  useEffect(() => {
    if (on) void bringOneClick();
  }, [on]);
  return on && it ? it.pressOf(p, m, t, on, ticket) : null;
}
type Parts = Pick<Go, 'BookLine' | 'ChartKey' | 'Said'>;
/** What stands of it elsewhere on the desk. Each looks itself whether it is on. */
export function OneClick<K extends keyof Parts>({ part, ...props }: { part: K } & ComponentProps<Parts[K]>) {
  const It = useGo()?.[part] as FunctionComponent<object> | undefined;
  return It ? <It {...props} /> : null;
}
