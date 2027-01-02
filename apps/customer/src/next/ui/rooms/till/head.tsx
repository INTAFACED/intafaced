/** The line above the till on the phone, in the till's own language. */
import type { JSX } from 'react';
import { Feedback } from '../../../base/feedback.tsx';
import { Speaks } from '../../../speech/speaks.tsx';
import { useSpeech } from '../../../speech/speech.ts';

export const TillHead = (p: { pays: boolean; back: (() => void) | undefined }): JSX.Element => (
  <Speaks>
    <Line {...p} />
  </Speaks>
);
/** The same name over the till on a laptop. */
export const TillTitle = (p: { pays: boolean }): JSX.Element => (
  <Speaks>
    <Name {...p} />
  </Speaks>
);
function Name({ pays }: { pays: boolean }): JSX.Element {
  const { say } = useSpeech();
  return <h1>{say(pays ? 'Pay' : 'Take a payment')}</h1>;
}
function Line({ pays, back }: { pays: boolean; back: (() => void) | undefined }): JSX.Element {
  const { say } = useSpeech();
  return (
    <header className="rm-back">
      <button type="button" className="back-to" onClick={back}>
        ← {say('Back')}
      </button>
      <h1>{say(pays ? 'Pay' : 'Take a payment')}</h1>
      <Feedback />
    </header>
  );
}
