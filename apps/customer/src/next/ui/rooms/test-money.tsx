import type { JSX } from 'react';
import { useSpeech } from '../../speech/speech.ts';

/** On every code, sale and receipt that isn't paid with real money, so that nobody at a counter takes one for a payment. One quiet line, the same everywhere. */
export const TestMoney = (): JSX.Element => (
  <p className="rk-note test-money" role="note">
    {useSpeech().say('Simulated money. Not a real payment.')}
  </p>
);
