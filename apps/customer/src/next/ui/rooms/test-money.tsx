import type { JSX } from 'react';
import './test-money.css';

/** On every sale and receipt that isn't paid with real money. Nobody behind a counter may ever take one of these screens for a payment. */
export const TestMoney = (): JSX.Element => (
  <p className="test-money" role="note">
    <b>SIMULATED MONEY</b> <span>NOT A REAL PAYMENT</span>
  </p>
);
