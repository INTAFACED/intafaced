/** Under the form that buys a coin to own, for whoever never ordered: that coin has no stop loss, and this press buys with one. */
import type { JSX } from 'react';
import { useNeverOrdered } from '../../base/never-ordered.ts';
import type { Asset } from '../../plug/markets.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import './with-stop.css';

export function WithStop({ a, go }: { a: Asset | null | undefined; go: (to: Page) => void }): JSX.Element | null {
  const plug = usePlug(),
    never = useNeverOrdered(plug),
    visits = useKnown(plug.who)?.as === 'visitor';
  if (!a?.future || !(never || visits)) return null;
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
