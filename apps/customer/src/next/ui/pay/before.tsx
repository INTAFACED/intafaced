/** What is still open towards the person who is about to be paid. It stands before the press, on the phone and on the Mac. */
import type { JSX } from 'react';
import type { PayItem } from '../../plug/pay.ts';
import { openSays } from './words.ts';

export const Before = ({ of }: { of: readonly PayItem[] }): JSX.Element => (
  <div className="pay-open" role="alert">
    {of.map((x) => (
      <p key={x.id}>{openSays(x)}</p>
    ))}
  </div>
);
