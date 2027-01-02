/** One thing that is asked of the protected account: looked at first, with what it means, when it counts and who signs it, and then held. */
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Refused } from '../../../plug.ts';
import type { Account, ProtectedOrder, ProtectedOutcome, ProtectedReviewed } from '../../../plug/protected.ts';
import { useKnown, usePlug, useSomeRead } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { Press } from '../bits.tsx';
import { atMost, long, soonerWords, soonest } from './ends.ts';
import { at as timeOf } from './rescue.tsx';
import { askedWords, calledOf, orderWords, same, short } from './said.ts';
import { useUnread } from './which.tsx';

export type Said = Refused | ProtectedOutcome;
export const Heard = ({ of }: { of: Said }): JSX.Element => (
  <p className={'result' in of && of.result === 'done' ? 'y-done' : 'y-wrong'} role="alert">
    {of.words}
  </p>
);
/** From when it holds. What the friends or the heir ask for has no second press here, so those two say it themselves. */
function whenWords(of: ProtectedOrder['do'], waits: number | null): { readonly when: string; readonly after: string | null } {
  if (waits === null) return { when: 'Immediately', after: null };
  return {
    when: `In ${long(waits)}`,
    after:
      of === 'bring back'
        ? 'Your new key can take over the account then.'
        : of === 'inherit'
          ? 'You can take the account then. The owner can end the claim before that with one press.'
          : 'You confirm it then. Until then you can stop it.',
  };
}
/** Every account this person has something to do with, and the one an order is for. */
function useAccount(of: ProtectedOrder): Account | null {
  const part = usePlug().protected,
    all: readonly Account[] = [
      ...useSomeRead(part?.accounts),
      ...useSomeRead(part?.looked),
      ...useSomeRead(part?.helps).map((one) => one.account),
    ];
  return of.do === 'protect' ? null : (all.find((one) => same(one.address, of.account)) ?? null);
}
/** Which account it is and what happens to it: said of the very thing that is confirmed, and not of the page it stands on. */
function What({ review }: { review: ProtectedReviewed }): JSX.Element {
  const of = review.order,
    part = usePlug().protected,
    key = useKnown(part?.key)?.address ?? null,
    offer = useKnown(part?.offer) ?? null,
    noHeirs = offer?.heirLater !== undefined,
    unread = useUnread(),
    at = of.do === 'protect' ? null : of.account,
    account = useAccount(of),
    asked = of.do === 'agree' ? account?.waiting.find((one) => one.id === of.id) : undefined,
    sooner = asked && account && offer ? soonest(account, asked, offer.waits) : null;
  return (
    <dl className="k-what">
      <dt>Account</dt>
      <dd>
        {at === null ? 'New protected account' : `${account ? `${calledOf(account)}, ` : unread ? '' : 'Not in your list, '}${short(at)}`}
      </dd>
      {asked && account ? (
        <>
          <dt>Request</dt>
          <dd>{askedWords(asked.deed)}</dd>
        </>
      ) : null}
      <dt>Action</dt>
      <dd>{orderWords(of, account, key, noHeirs)}</dd>
      <dt>{of.do === 'pay' ? 'Available' : 'Effective'}</dt>
      <dd>
        {sooner !== null ? `They can confirm it from ${timeOf(sooner)}` : whenWords(of.do, review.waits).when}
        {review.waits !== null && account ? <small>{timeOf(account.now + review.waits * 1000)}</small> : null}
      </dd>
      <dt>Signed by</dt>
      <dd>{review.signs === 'main key' ? 'Main key' : 'The wallet open here'}</dd>
      <dt>Network fee</dt>
      <dd>
        Up to {atMost(review.fee.amount)} {review.fee.asset}
      </dd>
    </dl>
  );
}
/** How much waits at the account this is for. */
function useWaiting(of: ProtectedOrder): number {
  const all = useSomeRead(usePlug().protected?.accounts);
  return of.do === 'protect' ? 0 : (all.find((one) => same(one.address, of.account))?.waiting.length ?? 0);
}
/** They wait for reasons of their own. */
const NEVER_SOONER: ReadonlySet<ProtectedOrder['do']> = new Set(['bring back', 'inherit']);
export function Order({
  order,
  look = 'Review',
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
    review = seen?.key === key ? seen.is : null,
    after = review && whenWords(order.do, review.waits).after,
    account = useAccount(order),
    waits = useKnown(part?.offer)?.waits ?? null,
    // Only what waits the long time gets shorter. A claim and an heir's notice never do.
    sooner = review && account && waits && review.waits === waits.slow && !NEVER_SOONER.has(order.do) ? soonerWords(account, waits) : null,
    later =
      review && order.do === 'protect' && waits?.agreed !== undefined
        ? `Check it all now. Later a lower limit counts at once, and anything that gives more away waits ${long(waits.slow)}${order.guardians.length ? `, or ${long(waits.agreed)} if one of your friends agrees` : ''}.`
        : null;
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
          <What review={review} />
          {review.means ? <p className="k-means">{review.means}</p> : null}
          {[sooner, later].filter(Boolean).map((one) => (
            <p key={one} className="y-say">
              {one}
            </p>
          ))}
          {after || review.instead || review.open || review.gift ? (
            <p className="y-say">
              {[
                after,
                review.instead ? 'Your previous confirmation hasn’t gone through yet. This replaces it.' : null,
                review.open ? 'An earlier request may still be open in your wallet. Reject it there first, or both can go through.' : null,
                review.gift
                  ? `The wallet open here ${review.gift.first ? 'first' : 'then'} sends your main key up to ${atMost(review.gift.amount)} ${review.gift.asset} for ${review.gift.first ? 'this fee' : 'the next one'}.`
                  : null,
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          ) : null}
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
