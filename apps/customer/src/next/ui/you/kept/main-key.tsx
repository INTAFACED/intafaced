/** The main key itself: where it is, and how it gets to a new phone while the old one still works. Then no friend has to do anything. */
import { useState, type JSX } from 'react';
import { someRead } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Known, Refused } from '../../../plug.ts';
import type { Account, MainKey as Key, Request } from '../../../plug/protected.ts';
import { NEVER, useKnown, usePlug, useSomeRead } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Press } from '../bits.tsx';
import { linkHandOver } from './ends.ts';
import { Copy } from './copy.tsx';
import { Heard, Order } from './order.tsx';
import { ByItself, CantSend, KeyLine } from './protect.tsx';
import { same, short } from './said.ts';
import { friendsBring } from './which.tsx';

/**
 * This browser forgets the key with every sign-out, and the device doesn't. So wherever these pages can stand without the account it is for, this stands
 * there too, whatever wallet is open or none: nothing begins by it, and the account comes with everything that can be done there, first of all the stop.
 * `account`: the one that stands there. Null: none does, or it is about another one.
 */
export function FindKey({
  account,
  small,
  another,
}: {
  account: Account | null;
  small?: boolean;
  /** One is here already, so it is about the key of another account. */ another?: boolean;
}): JSX.Element | null {
  const part = usePlug().protected,
    all = useLive<readonly Account[]>(part?.accounts ?? NEVER),
    asked = useLive<readonly Request[]>(part?.mine ?? NEVER),
    [found, setFound] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  if (!part) return null;
  const find = async (): Promise<void> => {
    setBusy(true);
    say(null);
    setFound(null);
    const out = await part.findKey();
    setBusy(false);
    if ('refused' in out) say(out);
    else if (!account) setFound(out.address);
    else {
      const words = notThis(out.address, account);
      if (words) say({ refused: 'next.another_key', words });
    }
  };
  return (
    <>
      {said ? <Heard of={said} /> : null}
      {found ? (
        <p className="y-say" role="status">
          {foundWords(found, all, asked)}
        </p>
      ) : null}
      <Press quiet off={busy} {...(small ? { small } : {})} press={() => void find()}>
        {busy ? 'Your device asks you…' : another ? 'Connect another main key' : 'Connect main key'}
      </Press>
    </>
  );
}
/** What is wrong with the key that was taken. Null: it is the one. While a new key of theirs is coming in, that one is it, and the old one only stops it. */
function notThis(key: string, { owner, next }: Account): string | null {
  if (same(key, next?.key)) return null;
  if (next?.yours)
    return `That is ${same(key, owner) ? 'your old' : 'another'} main key, ${short(key)}. The account opens for your new one, ${short(next.key)}. If your device offers more than one, take that one.`;
  if (same(key, owner)) return null;
  const coming = next ? `, and ${short(next.key)} asks to take it over` : '';
  return `That is another main key, ${short(key)}. This account listens to ${short(owner)}${coming}. If your device offers more than one, take ${next ? 'one of these' : 'the other'}.`;
}
/** That nothing belongs to a key is only said when both were read whole just now. Whoever came back with it would put it away for good. */
function foundWords(key: string, all: Known<readonly Account[]>, asked: Known<readonly Request[]>): string {
  const one = someRead(all).find(({ owner, next }) => same(owner, key) || same(next?.key, key));
  if (one) return `It is the key of ${one.name ?? 'your account'}, ${short(one.address)}.`;
  if (someRead(asked).some(({ newKey }) => same(newKey, key)))
    return `With the main key ${short(key)} you asked your friends to bring you back. Go on under “I lost my main key”.`;
  return all.is !== 'known' || asked.is !== 'known'
    ? `The main key ${short(key)} is here. What it belongs to can’t be read yet. Keep it, and look again in a moment.`
    : `The main key ${short(key)} is here, and no protected account listens to it. If your device offers more, take another one called “INTAFACED main key”.`;
}
/** On the device that is to hold it from now on: the old one said yes, and this one has to say it too. */
export function TakeOver({ account, phone }: { account: Account; phone: boolean }): JSX.Element | null {
  const part = usePlug().protected,
    key = useKnown(part?.key) ?? null,
    offer = useKnown(part?.offer) ?? null;
  if (account.next?.by !== 'main key' || account.next.key.toLowerCase() !== key?.address.toLowerCase()) return null;
  return (
    <div className="k-takes">
      <p className="y-lead">
        This account names the main key on this device as its next one. Take it over only if you asked for that on your old phone. Its
        friends, heir and limits stay. Name your everyday wallet again after it.
      </p>
      <ByItself offer={offer} />
      <Order order={{ do: 'accept', account: account.address }} look="Take it over here" hold="Hold to take it over" phone={phone} />
    </div>
  );
}
/** On the device with the new key that their friends named: the way to go on. Without it they read that this key can take the account over, and nothing takes it. */
export function TakeBack({ account, go }: { account: Account; go(act: Act): void }): JSX.Element | null {
  const { next, now } = account;
  if (!next || !friendsBring(account)) return null;
  return (
    <div className="k-takes">
      <p className="y-lead">
        {now < next.from
          ? 'The friends of this account named the main key on this device. Did you ask them to? Keep the device.'
          : 'The wait is over. The main key on this device can take the account over now.'}
      </p>
      <Press quiet={now < next.from} press={() => go({ do: next.overrules ? 'key taken' : 'key lost', id: account.address })}>
        {now < next.from ? 'See how long it takes' : 'Take the account back'}
      </Press>
    </div>
  );
}
export function MainKey({ account, phone }: { account: Account; phone: boolean }): JSX.Element {
  const part = usePlug().protected,
    key = useKnown(part?.key) ?? null,
    onlySigns = useKnown(part?.offer)?.onlySigns === true,
    more = useSomeRead(part?.accounts).some((one) => one.key === 'main' && one.address !== account.address),
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  if (account.key === 'wallet, closed')
    return <p className="y-say">A wallet of yours owns this account. Open it here first, then give the account a main key of its own.</p>;
  // That wallet would have to send what names the new key, so nobody is asked for their face for it before it can.
  if (account.key === 'wallet' && onlySigns) return <CantSend />;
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
          {busy ? 'Your phone asks you twice…' : 'Create main key here'}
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
