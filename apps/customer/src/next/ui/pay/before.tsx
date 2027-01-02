/** What is still open towards the person who is about to be paid. It stands before the press, on the phone and on the Mac. */
import type { JSX } from 'react';
import { useSpeech } from '../../speech/speech.ts';
import type { PayItem } from '../../plug/pay.ts';
import { openSays } from './more-words.ts';

export function Before({ of }: { of: readonly PayItem[] }): JSX.Element {
  const speech = useSpeech();
  return (
    <div className="pay-open" role="alert">
      {of.map((x) => (
        <p key={x.id}>{openSays(x, speech)}</p>
      ))}
    </div>
  );
}
