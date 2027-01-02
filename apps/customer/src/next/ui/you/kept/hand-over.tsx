/** On the device that holds the main key: it hands its accounts to the one that a new phone has just made. */
import type { JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import type { Account, Offer } from '../../../plug/protected.ts';
import { Press } from '../bits.tsx';
import { addressIn, long, soonerWords } from './ends.ts';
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
  if (!to) return <p className="y-say">This link is incomplete. Copy it again on your new phone.</p>;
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
            The account’s main key isn’t on this device, or this browser no longer knows it. If you just handed it over, this phone no
            longer controls the account. If not, open the link on the phone that holds the main key.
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
          Open “Protected money” on your new phone and take it over there. Until then this phone still controls the account.
        </p>
      ) : asked ? (
        <p className="y-lead">Requested. Confirm it here after the waiting period. Then the new phone takes over.</p>
      ) : (
        <>
          <p className="y-lead">
            The account moves to main key {short(to)}. Your new phone must show the same one. You confirm it in {long(offer.waits.slow)}.
            Until then you can stop it.
          </p>
          {offer.waits.agreed === undefined ? null : <p className="y-say">{soonerWords(account, offer.waits)}</p>}
          <p className="y-wrong">
            Continue only if you created that key yourself on your own new phone. If someone sent you this link, they would get everything
            in the account.
          </p>
          <ByItself offer={offer} />
          <Order
            order={{ do: 'move key', account: account.address, to }}
            look="This is my new phone"
            hold="Hold to hand it over"
            phone={phone}
          />
        </>
      )}
    </div>
  );
}
