/** On the device that holds the main key: it hands the account to the one that a new phone has just made. */
import type { JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Press } from '../bits.tsx';
import { addressIn, long } from './ends.ts';
import { Warnings } from './money.tsx';
import { Order } from './order.tsx';
import { short } from './protect.tsx';

export function HandOver({ id, phone, go }: { id: string | undefined; phone: boolean; go(act: Act): void }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    account = useKnown(part?.account) ?? null,
    to = addressIn(id),
    same = (key: string): boolean => key.toLowerCase() === to?.toLowerCase();
  if (!to) return <p className="y-say">This link isn’t whole. Copy it again on your new phone.</p>;
  if (!offer || !account)
    return <p className="y-say">There is no protected account here. Open this on the phone that holds your main key.</p>;
  const named = account.next !== null && same(account.next.key),
    asked = account.waiting.some(({ deed }) => deed.what === 'main key' && same(deed.to));
  return (
    <div className="k-set">
      <Warnings account={account} phone={phone} />
      {account.key !== 'main' ? (
        <p className="y-say">
          The account listens to a main key that isn’t on this device. Have you just handed it over? Then this phone has no say any more. If
          not, open the link on the phone that holds the main key.
        </p>
      ) : named ? (
        <p className="y-lead">
          Now open “Protected money” on your new phone and take it over there. Until then this phone still has the say.
        </p>
      ) : asked ? (
        <p className="y-lead">You asked for it. Come back here after the wait and do it. Then the new phone takes it over.</p>
      ) : (
        <>
          <p className="y-lead">
            The account goes to the main key {short(to)}, the one your new phone shows now. It counts after {long(offer.waits.slow)}, and
            until then you can stop it.
          </p>
          <p className="y-wrong">
            Go on only if you made that key yourself, on a phone in your hand. Whoever sent you this link gets everything that is in the
            account.
          </p>
          <Order order={{ do: 'move key', to }} look="It is my new phone" hold="Hold to hand it over" phone={phone} />
        </>
      )}
      <Press quiet press={() => go({ do: 'kept money' })}>
        See your protected money
      </Press>
    </div>
  );
}
