/**
 * One-click trading on perpetuals: off until the person switches it on, kept for the account that stands here, in this browser. While it is on, one press on
 * the ticket's key, on a row of the order book or on the key beside a price in the chart sends what `base/at-once-asks.ts` allows. Everything of that order
 * comes from the one ticket of its market, and stands beside the key before the press. The desk itself only looks whether it is on. All the rest
 * (`one-click-go.tsx`) is fetched then, and until it is here every order opens its review.
 */
import { useRef, type ComponentProps } from 'react';
import type { Market } from '../../plug';
import { later } from '../columns/later.tsx';
import { usePlug, useStored } from './core';
import type { Plan } from './parts/plan';

type All = typeof import('./one-click-go').All;
export const Late = later<ComponentProps<All>>(() => import('./one-click-go').then((m) => m.All));

/** For the ticket: its key, and the line over it. Null: its key opens the review. */
export function useOnePress(m: Market, t: Plan) {
  const p = usePlug(),
    [on] = useStored<string | null>('one-click', null),
    ticket = useRef(null),
    it = Late.useWay(!!on).is as All | null;
  return on && it ? it.pressOf(p, m, t, on, ticket) : null;
}
/** What stands of it elsewhere on the desk. Each looks itself whether it is on. */
export function OneClick(props: ComponentProps<All>) {
  const It = Late.useWay(false).is;
  return It && <It {...props} />;
}
