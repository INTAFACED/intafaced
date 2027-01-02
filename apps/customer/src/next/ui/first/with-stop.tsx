/** Under the form that buys a coin to own, for whoever never ordered: that coin has no stop loss, and this press buys with one. */
import { useState, type JSX } from 'react';
import { useNeverOrdered, useStranger } from '../../base/never-ordered.ts';
import type { Dec, Side } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { cash } from '../columns/figure.ts';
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

/**
 * After that press the same form stood there with another button, and six of eight new people asked themselves whether they have an account now.
 * `signsUp`: the press would still make it. `free`: what the account holds to trade with, once it is read and nothing is in the way. It stands in the
 * form all the time, because it has to remember that press while the account is being made.
 */
export function Opened({ signsUp, free }: { signsUp: boolean; free: Dec | null | undefined }): JSX.Element | null {
  const plug = usePlug(),
    [began, begin] = useState(signsUp);
  if (signsUp && !began) begin(true);
  if (!began || signsUp || !free) return null;
  return (
    <p className="first-stop" role="status">
      {plug.mode === 'practice'
        ? `Your account is open, with ${cash(free)} in simulated funds.`
        : `Your account is open, with ${cash(free)} to trade.`}
    </p>
  );
}

/** What a trade on the price isn't, in a word for each kind of market: "the coin itself" stood under the S&P 500. */
const NOT_YOURS: Readonly<Record<Asset['group'], string>> = {
  crypto: 'You don’t get the coin itself.',
  stock: 'You don’t get the share itself.',
  index: 'You don’t get the shares in it.',
  metal: 'You don’t get any metal.',
  commodity: 'Nothing is delivered to you.',
  currency: 'You don’t get the money itself.',
};
/** Under the question of a first order, where the amount is typed: what they buy is a trade on the price, and a purchase is what they believe it is. */
export const NotOwned = ({ side, of, name }: { side: Side; of: Asset | null | undefined; name: string }): JSX.Element | null =>
  side === 'long' ? (
    <p className="first-stop">{`A futures trade on the price of ${of?.name ?? name}. ${NOT_YOURS[of?.group ?? 'crypto']}`}</p>
  ) : null;
