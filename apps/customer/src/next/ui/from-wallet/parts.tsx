/** What the phone and the Mac both show in a review: what the wallet is about to ask, and what is still open from before. */
import type { JSX } from 'react';
import type { WalletOrder } from '../../plug/from-wallet.ts';
import { openSays } from './words.ts';

export const Asks = ({ of, times }: { of: readonly (readonly [string, string])[]; times: number }): JSX.Element => (
  <section className="fw-asks" aria-label="What your wallet asks">
    <h3>Your wallet asks you {times === 1 ? 'once' : times === 2 ? 'twice' : `${times} times`}</h3>
    <ol>
      {of.map(([what, why]) => (
        <li key={what}>
          <b>{what}</b>
          <span>{why}</span>
        </li>
      ))}
    </ol>
  </section>
);
export const Before = ({ of }: { of: readonly WalletOrder[] }): JSX.Element => (
  <div className="fw-open" role="alert">
    {of.map((x) => (
      <p key={x.id}>{openSays(x)}</p>
    ))}
  </div>
);
