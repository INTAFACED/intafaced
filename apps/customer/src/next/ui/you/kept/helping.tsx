/**
 * The other side: whom somebody helps back in, and whose heir they are. They get here first by the link their friend sent after setting it up, which
 * shows that it is the right wallet and leaves the friend's address with them. That address is what a person without any device needs first.
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { Refused } from '../../../plug.ts';
import type { Helped } from '../../../plug/protected.ts';
import { useKnown, usePlug, useSomeRead } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Mark, Press } from '../bits.tsx';
import { ONLY_OPEN_FRIEND } from '../../../base/protected-said.ts';
import { Draw } from './allow.tsx';
import { Copy } from './copy.tsx';
import { addressIn, GOOD, linkBad, long } from './ends.ts';
import { Heard, Order } from './order.tsx';
import { NotYet, Setting, startFrom } from './protect.tsx';
import { at } from './rescue.tsx';
import { short } from './said.ts';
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
      words: 'You take it yourself, and nobody has to say yes each time. They can end it at any moment.',
      worry: false,
    };
  if (!guardian && !heir)
    return {
      head: 'You have no part in this account now',
      words:
        'If you had an allowance from it, or a place as friend or heir, that has ended. You only hear our warnings about it. If it is yours, open “Protected money” on the device with its main key. If you don’t know whose it is, send nothing there and take it off your list.',
      worry: false,
    };
  if (account.next?.by === 'guardians')
    return {
      head: `A new key was named for ${name}`,
      words: `From ${at(account.next.from)} it can take the account over, and nothing leaves until then. If ${name} knows nothing of it, they have to stop it before.`,
      worry: true,
    };
  if (account.heir?.opens)
    return heir
      ? { head: 'You asked for the account', words: `If ${name} is there after all, one press of theirs ends it.`, worry: false }
      : {
          head: `The heir of ${name} asked for the account`,
          words: `They get it on ${at(account.heir.opens)}. If ${name} is alive, call them: one press of theirs ends it.`,
          worry: true,
        };
  if (account.waiting.length > 0 || account.next)
    return {
      head: `Pending request on the account of ${name}`,
      words: 'Their main key asked for a change. Mostly that is them. If they know nothing of it, somebody else has their key.',
      worry: true,
    };
  return {
    head: 'Nothing is going on',
    words: guardian
      ? 'If they lose their key they call you. Then you sign for their new one.'
      : 'Their account comes to you when they are gone. If they only lose their key, their friends bring them back, and you have nothing to do.',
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
  if (!part || !all) return <p className="y-say">The network can’t be read right now.</p>;
  if (asked && own.includes(asked.toLowerCase()))
    return <p className="y-say">This is your own account. Send the link to your friends: it opens on their devices, with their wallets.</p>;
  if (asked && !all.some((one) => one.who.address.toLowerCase() === asked.toLowerCase())) return <Named account={asked} />;
  if (!all.length) return <p className="y-say">Nobody has named you yet. When a friend does, they send you a link, and it opens here.</p>;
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
        Somebody named you for their protected money: as a friend who helps to bring them back if they lose their key, as the one who gets
        it when they are gone, or with an allowance that you take yourself. It costs you nothing, and nobody gets into your wallet by it.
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
        placeholder="What do you call them?"
        aria-label="What you call them"
        maxLength={40}
      />
      {said ? <Heard of={said} /> : null}
      <Press off={busy || !name.trim()} press={() => void keep()}>
        {busy ? 'One moment…' : 'Keep it here'}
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
      {of.may.length ? <Draw of={of} phone={phone} /> : null}
      <p className="k-address">{who.address}</p>
      {of.guardian || of.heir ? <Copy of={linkBad('key lost', who.address)}>Copy the link they need if they lose everything</Copy> : null}
      {of.heir && account.heir ? <Heir of={of} phone={phone} go={go} /> : null}
      <TakeOff
        address={who.address}
        asks="Don’t you know whose account this is?"
        then={`You get no more warnings about it. ${of.may.length ? 'Your allowance stays, and' : 'If you do help them,'} their link brings it back.`}
      />
    </div>
  );
}
/** They are gone. It opens in three steps: the silence, the asking, and the notice in which one press of theirs ends it. */
function Heir({ of: { account }, phone, go }: { of: Helped; phone: boolean; go(act: Act): void }): JSX.Element | null {
  const offer = useKnown(usePlug().protected?.offer) ?? null,
    heir = account.heir!;
  if (!offer) return null;
  if (account.restsUntil !== null)
    return <p className="y-say">It is being settled whose this account is. Until then you can’t ask for it.</p>;
  if (offer.heirLater) return <NotYet why={offer.heirLater} />;
  if (heir.opens === null)
    return account.now < heir.from ? (
      <>
        <p className="y-say">You can ask for the account from {at(heir.from)}, if their main key does nothing until then.</p>
        {offer.notYet ? <NotYet why={offer.notYet} /> : null}
      </>
    ) : (
      <>
        <p className="y-say">
          Their main key has been silent for {long(heir.silence)}. Try to reach them first: we tell them when you ask, and with their app
          closed only if their notifications are on.
        </p>
        {offer.notYet ? (
          <NotYet why={offer.notYet} />
        ) : (
          <Order order={{ do: 'inherit', account: account.address }} look="Ask for the account" hold="Hold to ask for it" phone={phone} />
        )}
      </>
    );
  return account.now < heir.opens ? (
    <p className="y-say">You asked for it. You can take it from {at(heir.opens)}, unless they show that they are there.</p>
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
