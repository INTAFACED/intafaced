/** The main key itself: where it is, and how it gets to a new phone while the old one still works. Then no friend has to do anything. */
import { useState, type JSX } from 'react';
import type { Refused } from '../../../plug.ts';
import type { Account, MainKey as Key } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { Press } from '../bits.tsx';
import { linkHandOver } from './ends.ts';
import { Copy } from './copy.tsx';
import { Heard, Order } from './order.tsx';
import { KeyLine, NotYet } from './protect.tsx';
import { same, short } from './said.ts';

/** This browser forgets the key with every sign-out, and the device doesn't. */
export function FindKey({ account }: { account: Account | null }): JSX.Element | null {
  const part = usePlug().protected,
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  if (!part) return null;
  const find = async (): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await part.findKey();
    setBusy(false);
    if ('refused' in out) say(out);
    else if (account && !same(out.address, account.owner) && !same(out.address, account.next?.key))
      say({
        refused: 'next.another_key',
        words: `That is another main key, ${short(out.address)}. This account listens to ${short(account.owner)}. If your device offers more than one, take the other.`,
      });
  };
  return (
    <>
      {said ? <Heard of={said} /> : null}
      <Press quiet off={busy} press={() => void find()}>
        {busy ? 'Your device asks you…' : 'My main key is on this device'}
      </Press>
    </>
  );
}
/** On the device that is to hold it from now on: the old one said yes, and this one has to say it too. */
export function TakeOver({ account, phone }: { account: Account; phone: boolean }): JSX.Element | null {
  const part = usePlug().protected,
    key = useKnown(part?.key) ?? null,
    notYet = useKnown(part?.offer)?.notYet;
  if (account.next?.by !== 'main key' || account.next.key.toLowerCase() !== key?.address.toLowerCase()) return null;
  return (
    <div className="k-takes">
      <p className="y-lead">
        Your account can come to this device now. Its friends, heir and limits stay. Name your everyday wallet again after it.
      </p>
      {notYet ? (
        <NotYet why={notYet} />
      ) : (
        <Order order={{ do: 'accept', account: account.address }} look="Take it over here" hold="Hold to take it over" phone={phone} />
      )}
    </div>
  );
}
export function MainKey({ account, phone }: { account: Account; phone: boolean }): JSX.Element {
  const part = usePlug().protected,
    key = useKnown(part?.key) ?? null,
    notYet = useKnown(part?.offer)?.notYet,
    more = (useKnown(part?.accounts) ?? []).some((one) => one.key === 'main' && one.address !== account.address),
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  if (account.key === 'wallet, closed')
    return <p className="y-say">A wallet of yours owns this account. Open it here first, then give the account a main key of its own.</p>;
  // A computer that somebody trades on is the last place for it, so there it is only said where it goes on.
  if (account.key === 'main' || (!phone && account.key !== 'wallet'))
    return (
      <>
        {key && account.key === 'main' ? <KeyLine of={key} /> : null}
        <p className="y-say">
          A new phone? Open your account on it, make a main key under “Main key” there, and open its link on the old one. Keep the old one
          until the new one has taken over.
        </p>
      </>
    );
  // From here on the account moves to another key, and only whoever can send gets it there.
  if (notYet) return <NotYet why={notYet} />;
  if (!key) {
    const work = async (go: Promise<Key | Refused>): Promise<void> => {
      setBusy(true);
      say(null);
      const out = await go;
      setBusy(false);
      if ('refused' in out) say(out);
    };
    return (
      <>
        <p className="y-lead">
          {account.key === 'wallet'
            ? 'The wallet that is open here is the main key too. Give the account a main key of its own, so that a stolen wallet can’t take it.'
            : 'Is this your new phone? Make a main key here. The one that holds it now then hands the account over.'}
        </p>
        {said ? <Heard of={said} /> : null}
        <Press off={busy} press={() => void work(part!.makeKey())}>
          {busy ? 'Your phone asks you twice…' : 'Make a main key here'}
        </Press>
        <Press quiet off={busy} press={() => void work(part!.findKey())}>
          It came along with my Apple or Google account
        </Press>
      </>
    );
  }
  if (account.key === 'wallet')
    return (
      <>
        <KeyLine of={key} both />
        {more ? (
          <p className="y-say">It holds another account of yours too. If you lose it, the friends of each account bring back that one.</p>
        ) : null}
        <Order
          order={{ do: 'move key', account: account.address, to: key.address }}
          look="Make it the main key of this account"
          hold="Hold to ask for it"
          phone={phone}
          off={account.next !== null}
        />
      </>
    );
  const to = linkHandOver(key.address);
  return (
    <>
      <p className="y-lead">
        Your new main key {short(key.address)} is here. Open this link on the device that holds the old one, and hand the account over
        there.
      </p>
      <Copy of={to}>Copy the link for my old phone</Copy>
      <p className="y-say">Is the old one gone? Then your friends bring you back: “I lost my main key”.</p>
    </>
  );
}
