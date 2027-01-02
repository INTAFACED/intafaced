/** A shop reads what its limit for 24 hours lets go before it has counted on more, with the way to the limit itself. It stands in the supplier's form, on the phone and on the Mac. */
import { useContext, type JSX } from 'react';
import { cmp, mul } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { useSpeech } from '../../speech/speech.ts';
import { HouseIs, useKnown, usePlug } from '../columns/kit.tsx';
import { limitWords, useRaise } from './limit-words.ts';

/**
 * Near is four fifths of what may still go: below that nobody has to think of it. `said`: what the form says already, which isn't said twice. `under`: it
 * stands under "You can send now" (`CanSend`), which leads to the limit itself as soon as that lets less go than the wallet has.
 */
export function LimitNear({
  amount,
  said,
  note,
  under = false,
}: {
  amount: Dec | null;
  said: string | undefined;
  note: string;
  under?: boolean;
}): JSX.Element | null {
  const now = useKnown(usePlug().pay?.now),
    { leave } = useContext(HouseIs),
    speech = useSpeech(),
    raise = useRaise(amount);
  if (!now?.today || now.off || amount === null || cmp(mul(amount, '5', 'ceil'), mul(now.today.left, '4', 'floor')) < 0) return null;
  const words = limitWords(now, speech, amount),
    // The button of the form leads there already.
    leads = !!leave && !raise && !(under && now.most !== null && cmp(now.today.left, now.most) < 0);
  return words === said && !leads ? null : (
    <div className="pay-limit" aria-live="polite">
      {words === said ? null : <p className={note}>{words}</p>}
      {leads ? (
        <button type="button" onClick={() => leave({ room: 'more', part: 'limits' })}>
          {speech.say('Daily limit')}
        </button>
      ) : null}
    </div>
  );
}
