/** Under the form that buys a coin to own, for whoever never ordered: that coin has no stop loss, and this press buys with one. */
import type { JSX } from 'react';
import { useNeverOrdered, useStranger } from '../../base/never-ordered.ts';
import type { Side } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { usePlug } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import './with-stop.css';

export function WithStop({ a, go }: { a: Asset | null | undefined; go: (to: Page) => void }): JSX.Element | null {
  const plug = usePlug(),
    never = useNeverOrdered(plug),
    stranger = useStranger(plug);
  if (!a?.future || !(never || stranger)) return null;
  const to: Page = { k: 'trade', id: a.id, market: a.future, side: 'long', lever: 1 };
  return (
    <p className="first-stop">
      <span>This buys the coin itself. It has no stop loss.</span>{' '}
      <button type="button" onClick={() => go(to)}>
        Buy with a stop loss
      </button>
    </p>
  );
}

/** To a stranger over the press that makes their account: what it begins with. Only where we give the first dollars. */
export const StartsWith = (): JSX.Element | null =>
  usePlug().mode === 'practice' ? <p className="first-stop">A new account starts with simulated funds.</p> : null;

/** In the short form of a first order: it is a trade on the price, and a purchase is what they believe it is. */
export const NotOwned = ({ side }: { side: Side }): JSX.Element | null =>
  side === 'long' ? <p className="first-stop">You earn or lose with the price. You don’t own the coin itself.</p> : null;
