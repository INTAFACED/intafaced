import type { JSX } from 'react';

/** On every code, sale and receipt that isn't paid with real money, so that nobody at a counter takes one for a payment. One quiet line, the same everywhere. */
export const TestMoney = (): JSX.Element => (
  <p className="rk-note test-money" role="note">
    Simulated money. Not a real payment.
  </p>
);
