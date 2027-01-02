/** What is still open towards the person who is about to be paid. It stands before the press, on the phone and on the Mac. */
import type { JSX } from 'react';
import { useSpeech } from '../../speech/speech.ts';
import type { PayItem, PayReviewed } from '../../plug/pay.ts';
import { openSays, tellsOf } from './more-words.ts';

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
/** What is good to know before the yes, one line each and only when it is so. */
export function Tells({ of }: { of: PayReviewed }): JSX.Element | null {
  const all = tellsOf(of, useSpeech());
  return all.length ? (
    <div className="pay-tells" role="status">
      {all.map((words) => (
        <p key={words}>{words}</p>
      ))}
    </div>
  ) : null;
}
