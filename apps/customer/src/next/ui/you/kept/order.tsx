/** One thing that is asked of the protected account: looked at first, with what it means, when it counts and who signs it, and then held. */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Refused } from '../../../plug.ts';
import type { Account, ProtectedOrder, ProtectedOutcome, ProtectedReviewed } from '../../../plug/protected.ts';
import { useKnown, usePlug, useSomeRead } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Press } from '../bits.tsx';
import { atMost, long } from './ends.ts';
import { calledOf, orderWords, same, short } from './said.ts';
import { useUnread } from './which.tsx';

export type Said = Refused | ProtectedOutcome;
export const Heard = ({ of }: { of: Said }): JSX.Element => (
  <p className={'result' in of && of.result === 'done' ? 'y-done' : 'y-wrong'} role="alert">
    {of.words}
  </p>
);
/** Which account it is and what happens to it: said of the very thing that is confirmed, and not of the page it stands on. */
function What({ of }: { of: ProtectedOrder }): JSX.Element {
  const part = usePlug().protected,
    all: readonly Account[] = [
      ...useSomeRead(part?.accounts),
      ...useSomeRead(part?.looked),
      ...useSomeRead(part?.helps).map((one) => one.account),
    ],
    key = useKnown(part?.key)?.address ?? null,
    noHeirs = useKnown(part?.offer)?.heirLater !== undefined,
    unread = useUnread(),
    at = of.do === 'protect' ? null : of.account,
    account = all.find((one) => same(one.address, at)) ?? null;
  return (
    <dl className="k-what">
      <dt>Account</dt>
      <dd>
        {at === null ? 'A new one of yours' : `${account ? `${calledOf(account)}, ` : unread ? '' : 'Not in your list, '}${short(at)}`}
      </dd>
      <dt>What happens</dt>
      <dd>{orderWords(of, account, key, noHeirs)}</dd>
    </dl>
  );
}
/** How much waits at the account this is for. */
function useWaiting(of: ProtectedOrder): number {
  const all = useSomeRead(usePlug().protected?.accounts);
  return of.do === 'protect' ? 0 : (all.find((one) => same(one.address, of.account))?.waiting.length ?? 0);
}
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
    // What was only asked for says so until it is done or stopped, and no longer.
    [asked, setAsked] = useState(false),
    waiting = useWaiting(order),
    before = useRef(waiting),
    [step, tell] = useState(''),
    [busy, setBusy] = useState(false),
    here = useRef(true),
    // What was looked at counts only for what stands there now.
    review = seen?.key === key ? seen.is : null;
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  useEffect(() => {
    if (asked && waiting < before.current) say(null);
    before.current = waiting;
  }, [asked, waiting]);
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
      setAsked(out.result === 'done' && it.waits !== null);
      if (out.result === 'done') done?.();
    };
  return (
    <div className="k-order">
      {review ? (
        <>
          <What of={review.order} />
          {review.means ? <p className="k-means">{review.means}</p> : null}
          <p className="y-say">
            {review.waits === null
              ? 'It counts at once. '
              : order.do === 'bring back'
                ? `Your new key can take the account after ${long(review.waits)}. `
                : order.do === 'inherit'
                  ? `You can take it after ${long(review.waits)}. One press of theirs until then ends that. `
                  : `It counts after ${long(review.waits)}. Until then you can stop it. `}
            {review.instead ? 'What you confirmed before it hasn’t gone through yet. This takes its place, so that one won’t go. ' : ''}
            {review.signs === 'main key' ? 'Your main key signs it. ' : 'The wallet that is open here signs it. '}
            The network takes at most {atMost(review.fee.amount)} {review.fee.asset}
            {review.gift
              ? `, and the wallet that is open here ${review.gift.first ? 'first' : 'then'} gives your main key up to ${atMost(review.gift.amount)} ${review.gift.asset} for ${review.gift.first ? 'it' : 'the next time'}`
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
