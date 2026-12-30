/** One thing that is asked of the protected account: looked at first, with what it means, when it counts and who signs it, and then held. */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Refused } from '../../../plug.ts';
import type { ProtectedOrder, ProtectedOutcome, ProtectedReviewed } from '../../../plug/protected.ts';
import { usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Press } from '../bits.tsx';
import { atMost, long } from './ends.ts';

export type Said = Refused | ProtectedOutcome;
export const Heard = ({ of }: { of: Said }): JSX.Element => (
  <p className={'result' in of && of.result === 'done' ? 'y-done' : 'y-wrong'} role="alert">
    {of.words}
  </p>
);
export function Order({
  order,
  look = 'Look at it once more',
  hold,
  phone,
  off,
  red,
  quiet,
  done,
}: {
  order: ProtectedOrder;
  /** On the first press. */ look?: ReactNode;
  /** On the one that sends it. */ hold: ReactNode;
  phone: boolean;
  off?: boolean;
  red?: boolean;
  quiet?: boolean;
  done?(): void;
}): JSX.Element {
  const part = usePlug().protected,
    key = JSON.stringify(order),
    [seen, setSeen] = useState<{ key: string; is: ProtectedReviewed } | null>(null),
    [said, say] = useState<Said | null>(null),
    [step, tell] = useState(''),
    [busy, setBusy] = useState(false),
    here = useRef(true),
    // What was looked at counts only for what stands there now.
    review = seen?.key === key ? seen.is : null;
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const look_ = async (): Promise<void> => {
      setBusy(true);
      say(null);
      const out = await part!.review(order);
      if (!here.current) return;
      setBusy(false);
      if ('refused' in out) say(out);
      else setSeen({ key, is: out });
    },
    send = async (it: ProtectedReviewed): Promise<void> => {
      setBusy(true);
      say(null);
      const out = await part!.send(it, (words) => here.current && tell(words));
      if (!here.current) return;
      setBusy(false);
      tell('');
      setSeen(null);
      say(out);
      if (out.result === 'done') done?.();
    };
  return (
    <div className="k-order">
      {review ? (
        <>
          {review.means ? <p className="k-means">{review.means}</p> : null}
          <p className="y-say">
            {review.waits === null
              ? 'It counts at once. '
              : order.do === 'bring back'
                ? `Your new key can take the account after ${long(review.waits)}. `
                : order.do === 'inherit'
                  ? `You can take it after ${long(review.waits)}. One press of theirs until then ends that. `
                  : `It counts after ${long(review.waits)}. Until then you can stop it. `}
            {review.signs === 'main key' ? 'Your main key signs it. ' : 'The wallet that is open here signs it. '}
            The network takes at most {atMost(review.fee.amount)} {review.fee.asset}
            {review.gift
              ? `, and your everyday wallet ${review.gift.first ? 'first' : 'then'} gives your main key up to ${atMost(review.gift.amount)} ${review.gift.asset} for ${review.gift.first ? 'it' : 'the next time'}`
              : ''}
            .
          </p>
        </>
      ) : null}
      {said ? <Heard of={said} /> : null}
      {step ? <p className="y-say">{step}</p> : null}
      {review ? (
        <Hold off={busy} thumb={phone} {...(red ? { red } : {})} go={() => void send(review)}>
          {hold}
        </Hold>
      ) : (
        <Press off={busy || !!off} {...(quiet ? { quiet } : {})} press={() => void look_()}>
          {busy ? 'One moment…' : look}
        </Press>
      )}
    </div>
  );
}
