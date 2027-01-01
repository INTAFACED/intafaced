/** On the device that holds the main key: it hands its accounts to the one that a new phone has just made. */
import type { JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import type { Account, Offer } from '../../../plug/protected.ts';
import { Press } from '../bits.tsx';
import { addressIn, long } from './ends.ts';
import { FindKey } from './main-key.tsx';
import { Warnings } from './money.tsx';
import { Order } from './order.tsx';
import { ByItself } from './protect.tsx';
import { calledOf, short } from './said.ts';
import { useUnread } from './which.tsx';

export function HandOver({ id, phone, go }: { id: string | undefined; phone: boolean; go(act: Act): void }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    accounts = useKnown(part?.accounts) ?? [],
    unread = useUnread(),
    held = accounts.filter((one) => one.key === 'main'),
    to = addressIn(id);
  if (!to) return <p className="y-say">This link isn’t whole. Copy it again on your new phone.</p>;
  if (!offer || !accounts.length)
    return (
      <div className="k-set">
        <p className="y-say">{unread ?? 'There is no protected account here. Open this on the phone that holds your main key.'}</p>
        <FindKey account={null} />
      </div>
    );
  return (
    <div className="k-set">
      {held.length ? (
        held.map((one) => <One key={one.address} account={one} many={accounts.length > 1} to={to} offer={offer} phone={phone} />)
      ) : (
        <>
          <p className="y-say">
            The account listens to a main key that isn’t on this device, or this browser forgot it. Have you just handed it over? Then this
            phone has no say any more. If not, open the link on the phone that holds the main key.
          </p>
          <FindKey account={null} />
        </>
      )}
      <Press quiet press={() => go({ do: 'kept money', ...(accounts[0] ? { id: accounts[0].address } : {}) })}>
        See your protected money
      </Press>
    </div>
  );
}
function One({
  account,
  many,
  to,
  offer,
  phone,
}: {
  account: Account;
  /** They have others too, so it is said which one this is. */ many: boolean;
  to: string;
  offer: Offer;
  phone: boolean;
}): JSX.Element {
  const same = (key: string): boolean => key.toLowerCase() === to.toLowerCase(),
    named = account.next !== null && same(account.next.key),
    asked = account.waiting.some(({ deed }) => deed.what === 'main key' && same(deed.to));
  return (
    <div className="k-part">
      {many ? (
        <h3>
          {calledOf(account)} <small>{short(account.address)}</small>
        </h3>
      ) : null}
      <Warnings account={account} phone={phone} />
      {named ? (
        <p className="y-lead">
          Now open “Protected money” on your new phone and take it over there. Until then this phone still has the say.
        </p>
      ) : asked ? (
        <p className="y-lead">You asked for it. Come back here after the wait and confirm it. Then the new phone takes it over.</p>
      ) : (
        <>
          <p className="y-lead">
            The account goes to the main key {short(to)}, the one your new phone shows now. You confirm it in {long(offer.waits.slow)}, and
            until then you can stop it.
          </p>
          <p className="y-wrong">
            Go on only if you made that key yourself, on a phone in your hand. Whoever sent you this link gets everything that is in the
            account.
          </p>
          <ByItself offer={offer} />
          <Order
            order={{ do: 'move key', account: account.address, to }}
            look="It is my new phone"
            hold="Hold to hand it over"
            phone={phone}
          />
        </>
      )}
    </div>
  );
}
