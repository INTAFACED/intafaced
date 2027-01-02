/**
 * The other side: whom somebody helps back in, and whose heir they are. They get here first by the link their friend sent after setting it up, which
 * shows that it is the right wallet and leaves the friend's address with them. That address is what a person without any device needs first.
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { Refused } from '../../../plug.ts';
import type { Helped, WaitingDeed } from '../../../plug/protected.ts';
import { useKnown, usePlug, useSomeRead } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Mark, Press } from '../bits.tsx';
import { ONLY_OPEN_FRIEND } from '../../../base/protected-said.ts';
import { Draw } from './allow.tsx';
import { Copy } from './copy.tsx';
import { addressIn, GOOD, linkBad, long, soonest } from './ends.ts';
import { Heard, Order } from './order.tsx';
import { NotYet, Setting, startFrom } from './protect.tsx';
import { at } from './rescue.tsx';
import { askedWords, same, short } from './said.ts';
import { TakeOff } from './unwarned.tsx';

/** What goes on at that account. `worry`: they had better call, because only the person knows whether it is right. */
export function helpedNow({ who, account, guardian, heir, may }: Helped): {
  readonly head: string;
  readonly words: string;
  readonly worry: boolean;
} {
  const name = who.name ?? 'your friend';
  if (!guardian && !heir && may.length)
    return {
      head: `${name} gives you an allowance`,
      words: 'You can withdraw it without asking each time. They can end it at any time.',
      worry: false,
    };
  if (!guardian && !heir)
    return {
      head: 'You have no role in this account now',
      words:
        'Any allowance or role as friend or heir has ended. You still get our warnings about it. If the account is yours, open “Protected money” on the device with its main key. If you don’t know whose it is, send nothing there and remove it from your list.',
      worry: false,
    };
  if (account.next?.by === 'guardians')
    return {
      head: `A new key was named for ${name}`,
      words: `From ${at(account.next.from)} it can take over the account. Withdrawals are blocked until then. If ${name} didn’t ask for this, they must stop it before then.`,
      worry: true,
    };
  if (account.heir?.opens)
    return heir
      ? { head: 'You claimed the account', words: `${name} can end the claim with one press.`, worry: false }
      : {
          head: `The heir of ${name} claimed the account`,
          words: `They can take it from ${at(account.heir.opens)}. If ${name} is alive, call them. One press by ${name} ends the claim.`,
          worry: true,
        };
  if (account.waiting.length > 0 || account.next)
    return {
      head: `Pending request on the account of ${name}`,
      words: 'Their main key requested a change. Ask them about it. If they didn’t request it, someone else has their key.',
      worry: true,
    };
  return {
    head: 'Nothing pending',
    words: guardian
      ? 'If they lose their main key, they call you and you sign for the new one. If they request a large withdrawal, you can agree here so it goes sooner.'
      : 'You can claim their account when they are gone. If they only lose their key, their friends recover the account and you have nothing to do.',
    worry: false,
  };
}
export function Helping({ id, phone, go }: { id: string | undefined; phone: boolean; go(act: Act): void }): JSX.Element {
  const part = usePlug().protected,
    all = useKnown(part?.helps),
    own = useSomeRead(part?.accounts).map((one) => one.address.toLowerCase()),
    asked = addressIn(id),
    /** Whose heir they were a moment ago. */ heirOf = useRef<readonly string[]>([]);
  // It has just become theirs: from here on they see it, and not a list that it has left.
  useEffect(() => {
    const got = own.find((one) => heirOf.current.includes(one));
    if (got) go({ do: 'kept money', id: got });
    heirOf.current = (all ?? []).flatMap((one) => (one.heir ? [one.who.address.toLowerCase()] : []));
  });
  if (!part || !all) return <p className="y-say">Network data can’t be read right now.</p>;
  if (asked && own.includes(asked.toLowerCase()))
    return (
      <p className="y-say">This is your own account. Send the link to your friends. They open it on their devices, with their wallets.</p>
    );
  if (asked && !all.some((one) => one.who.address.toLowerCase() === asked.toLowerCase())) return <Named account={asked} />;
  if (!all.length) return <p className="y-say">Nobody has named you yet. A friend who names you sends you a link, which opens here.</p>;
  return (
    <div className="k-set k-helped">
      {all.map((one) => (
        <One key={one.who.address} of={one} phone={phone} go={go} />
      ))}
      {all.some((one) => one.guardian || one.heir) ? <p className="y-say">{ONLY_OPEN_FRIEND}</p> : null}
    </div>
  );
}
function Named({ account }: { account: string }): JSX.Element {
  const part = usePlug().protected,
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  const keep = async (): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await part!.help(account, name);
    setBusy(false);
    if (out !== true) say(out);
  };
  return (
    <div className="k-set">
      <p className="y-lead">
        Someone named you for their protected money: as a friend who helps recover the account if they lose their main key, as their heir,
        or with an allowance. It is free and gives nobody access to your wallet.
      </p>
      <p className="y-say">{ONLY_OPEN_FRIEND}</p>
      <dl className="k-what">
        <dt>Their account</dt>
        <dd>{short(account)}</dd>
      </dl>
      <input
        className="k-field"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name them"
        aria-label="What you call them"
        maxLength={40}
      />
      {said ? <Heard of={said} /> : null}
      <Press off={busy || !name.trim()} press={() => void keep()}>
        {busy ? 'Loading…' : 'Save'}
      </Press>
    </div>
  );
}
function One({ of, phone, go }: { of: Helped; phone: boolean; go(act: Act): void }): JSX.Element {
  const { who, account } = of,
    now = helpedNow(of);
  return (
    <div className="k-part">
      <h3>
        {who.name ?? short(who.address)}{' '}
        <small>
          {of.heir
            ? of.guardian
              ? 'you help, and you are the heir'
              : 'you are the heir'
            : of.guardian
              ? 'you help'
              : of.may.length
                ? 'your allowance'
                : 'on your list'}
        </small>
      </h3>
      <p className={now.worry ? 'k-key copied' : 'k-key'}>
        <Mark of={now.worry ? 'alarm' : of.guardian || of.heir || of.may.length ? 'check' : 'what'} />
        <span>
          <b>{now.head}</b>
          <small>{now.words}</small>
        </span>
      </p>
      {of.guardian ? account.waiting.map((one) => <Agree key={one.id} of={of} one={one} phone={phone} />) : null}
      {of.may.length ? <Draw of={of} phone={phone} /> : null}
      <p className="k-address">{who.address}</p>
      {of.guardian || of.heir ? <Copy of={linkBad('key lost', who.address)}>Copy their recovery link</Copy> : null}
      {of.heir && account.heir ? <Heir of={of} phone={phone} go={go} /> : null}
      <TakeOff
        address={who.address}
        asks="Don’t know whose account this is?"
        then={`You get no more warnings about it. ${of.may.length ? 'Your allowance stays, and' : 'If you do help them,'} their link adds it back.`}
      />
    </div>
  );
}
/**
 * What waits at their account, whole, and the one thing a friend can do about it. Without a word from them it waits the long time by itself, so nobody has
 * to hurry. They call first: whoever has the key can have asked for it too.
 */
function Agree({ of: { who, account, heir }, one, phone }: { of: Helped; one: WaitingDeed; phone: boolean }): JSX.Element {
  const waits = useKnown(usePlug().protected?.offer)?.waits,
    name = who.name ?? 'your friend',
    sooner = waits ? soonest(account, one, waits) : null,
    { deed } = one;
  return (
    <div className="k-asks">
      <p className="y-lead">{askedWords(deed)}</p>
      {deed.what === 'pay' ? (
        <p className="y-say">
          {same(deed.to.address, account.everyday)
            ? 'That is their everyday wallet.'
            : 'That isn’t their everyday wallet. Ask whose it is.'}
        </p>
      ) : null}
      {one.agreed ? <p className="y-say">{one.agreed.name ?? short(one.agreed.address)} agreed to it.</p> : null}
      <p className="y-say">{account.now >= one.from ? 'They can confirm it now.' : `They can confirm it from ${at(one.from)}.`}</p>
      {sooner === null ? null : (
        <p className="y-say">{heir ? 'You are also the heir, so only another friend can agree.' : `If you agree, from ${at(sooner)}.`}</p>
      )}
      {sooner === null || heir ? null : (
        <>
          <p className="y-say">Call {name} on a number you already had. If they requested nothing, don’t agree: they must stop it.</p>
          <Order
            order={{ do: 'agree', account: account.address, id: one.id }}
            look="I called, and they want this"
            hold="Hold to agree"
            phone={phone}
          />
        </>
      )}
    </div>
  );
}
/** They are gone. It opens in three steps: the silence, the asking, and the notice in which one press of theirs ends it. */
function Heir({ of: { account }, phone, go }: { of: Helped; phone: boolean; go(act: Act): void }): JSX.Element | null {
  const offer = useKnown(usePlug().protected?.offer) ?? null,
    heir = account.heir!;
  if (!offer) return null;
  if (account.restsUntil !== null)
    return <p className="y-say">There is an open claim on this account. You can’t claim it until that is settled.</p>;
  if (offer.heirLater) return <NotYet why={offer.heirLater} />;
  if (heir.opens === null)
    return account.now < heir.from ? (
      <>
        <p className="y-say">You can claim the account from {at(heir.from)}, unless they show before then that they are active.</p>
        {offer.notYet ? <NotYet why={offer.notYet} /> : null}
      </>
    ) : (
      <>
        <p className="y-say">
          They haven’t shown that they are active for {long(heir.silence)}. Try to reach them first. We tell them about your claim, but with
          their app closed only if their notifications are on.
        </p>
        {offer.notYet ? (
          <NotYet why={offer.notYet} />
        ) : (
          <Order order={{ do: 'inherit', account: account.address }} look="Claim account" hold="Hold to claim account" phone={phone} />
        )}
      </>
    );
  return account.now < heir.opens ? (
    <p className="y-say">Claimed. You can take it from {at(heir.opens)}, unless they end the claim before then.</p>
  ) : (
    <Setting
      offer={offer}
      start={{ ...startFrom(account, offer), friends: GOOD, people: [], heir: null }}
      take={{ account: account.address, as: 'heir' }}
      phone={phone}
      done={() => go({ do: 'kept money', id: account.address })}
    />
  );
}
