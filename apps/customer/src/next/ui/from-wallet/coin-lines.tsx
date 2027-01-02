/** On the page of a coin: the orders of it that the wallet still waits with, kept apart from the wallet forms so a coin page loads none of them. */
import type { JSX } from 'react';
import type { WalletOrder } from '../../plug/from-wallet.ts';
import { Face } from '../columns/kit.tsx';
import { Line } from '../phone/home.tsx';
import { useWalletOrders } from './form.ts';
import { isOver, nameOf, stateOf, sum, underOf } from './words.ts';
import './from-wallet.css';

/** One line of an order, in any list on the phone. */
export const WalletLine = ({ x }: { x: WalletOrder }): JSX.Element => (
  <Line
    className="fw-line"
    to={{ k: 'fromwallet', id: x.id }}
    face={<Face of={x.coin} />}
    name={nameOf(x)}
    sub={<span className={stateOf(x)[1]}>{underOf(x)}</span>}
    b={x.got ? sum(x.got) : undefined}
  />
);

/** On the page of a coin: the orders of it that the wallet still waits with. */
export function CoinWalletLines({ coin }: { coin: string }): JSX.Element | null {
  const all = useWalletOrders().filter((x) => x.coin === coin && !isOver(x));
  return all.length ? (
    <div className="fw-coin">
      <h3>From your wallet</h3>
      {all.map((x) => (
        <WalletLine key={x.id} x={x} />
      ))}
    </div>
  ) : null;
}
