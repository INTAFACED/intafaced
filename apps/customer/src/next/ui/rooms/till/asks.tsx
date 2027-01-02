/** The wallet they brought shows a question and waits for their yes, as in every room that pays (`pay/wallet-asks.tsx`), in the language of the till. */
import type { JSX } from 'react';
import { NOT_YET } from '../../../base/known.ts';
import type { Plug } from '../../../plug.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { useKnown } from '../../columns/kit.tsx';

export function Asks({ plug: { pay } }: { plug: Plug }): JSX.Element | null {
  const now = useKnown(pay?.asking ?? NOT_YET),
    { say } = useSpeech();
  if (!now) return null;
  const { name, older, left, stays } = now;
  return (
    <>
      <p role="status">
        {left
          ? say('{name} still shows a question you went back from. A yes to it now does nothing.', { name })
          : older
            ? say('{name} still shows an older question. Reject that one, then confirm this.', { name })
            : say('Waiting for {name}. Confirm there.', { name })}
      </p>
      {left || stays ? null : (
        <button type="button" className="till-back" onClick={() => pay?.leaveAsked?.()}>
          {say('Cancel')}
        </button>
      )}
    </>
  );
}
