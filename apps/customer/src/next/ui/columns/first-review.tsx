/** The review of somebody's very first order, on the laptop and the phone: what it buys and what its stop loses come first, in one sentence. */
import type { JSX, ReactNode } from 'react';
import { noLess } from '../../base/cents.ts';
import { abs, cmp } from '../../base/dec.ts';
import { reviewStop } from '../../base/exits.ts';
import { useBegins } from '../../base/first-order.ts';
import { useNeverOrdered } from '../../base/never-ordered.ts';
import type { Draft, Market, Plug, Preview } from '../../plug.ts';
import { cash, many, priced } from './figure.ts';
import { LossLine } from './LossLine.tsx';
import './first-review.css';

export interface FirstReview {
  readonly title: string;
  readonly line: JSX.Element;
}
/** Null: they ordered before, or this order is more than one at the market with its stop. Then the review is the one of every order. */
export function useFirstReview(plug: Plug, draft: Draft, m: Market | null, v: Preview | null | undefined): FirstReview | null {
  const atMarket = m?.kind === 'perp' && draft.do === 'open' && draft.kind === 'market',
    begins = useBegins(useNeverOrdered(plug, atMarket), false);
  if (!begins || !m || !v?.size || draft.do !== 'open' || draft.kind !== 'market' || draft.when || draft.spread || v.effect !== 'opens')
    return null;
  if (draft.target !== 'none' || v.targets?.length || (draft.leverage && draft.leverage !== '1')) return null;
  const stop = reviewStop(draft, v);
  if (!stop.at || !stop.makes || cmp(stop.makes, '0') >= 0) return null;
  return {
    title: `${draft.side === 'long' ? 'Buy' : 'Short'} ${m.base}`,
    line: <LossLine side={draft.side} size={many(v.size, 8)} coin={m.base} at={priced(m, stop.at)} cost={cash(noLess(abs(stop.makes)))} />,
  };
}
/** Every figure of the order is there before they say yes. Somebody new isn't met by all of them at once. */
export const AllFigures = ({ children }: { children: ReactNode }): JSX.Element => (
  <details className="first-all">
    <summary>All figures</summary>
    {children}
  </details>
);
