/**
 * The two bad days: the main key is lost, or somebody else has it. Both go the same way, a new key and enough friends who say it is you, and differ in
 * how many and how long. So it is one flow, and what it says of the other day stands in `DAYS`.
 */
import type { SomeRead } from '../../../base/known.ts';
import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react';
import { cmp, round } from '../../../base/dec.ts';
import type { Dec, Refused } from '../../../plug.ts';
import type { Account, Asked, MainKey, Offer, ProtectedOrder, ProtectedOutcome, Request } from '../../../plug/protected.ts';
import { useKnown, usePlug, cash } from '../../columns/kit.tsx';
import { dateWords, timeWords } from '../../columns/locale.ts';
import type { Act } from '../../columns/trail.ts';
import { Mark, Press } from '../bits.tsx';
import { addressIn, DAY, linkBad, linkTo, long } from './ends.ts';
import { FindKey } from './main-key.tsx';
import { Heard, Order } from './order.tsx';
import { Unwarned } from './unwarned.tsx';
import { ByItself, Setting, Square, startFrom } from './protect.tsx';
import { same, short } from './said.ts';
import { requestFor, Which, type Picked } from './which.tsx';

export type Old = 'lost' | 'taken';
export const DAYS: Readonly<Record<Old, { title: string; head: string; wait: keyof Offer['waits'] }>> = {
  lost: { title: 'I lost my main key', head: 'Your friends bring you back', wait: 'recovery' },
  taken: { title: 'Somebody else has my main key', head: 'Your friends shut them out', wait: 'overrule' },
};
export const at = (ms: number): string =>
  `${dateWords(ms, { weekday: 'long', day: 'numeric', month: 'long' })}, ${timeWords(ms, { hour: '2-digit', minute: '2-digit' })}`;

/** Where somebody stands on that way. */
export interface Where {
  readonly step: 'key' | 'friends' | 'hand in' | 'wait' | 'take';
  readonly needed: number;
  readonly signed: number;
  readonly waits: number;
  /** The network's time at which it is theirs. Null: the friends aren't through yet. */
  readonly opens: number | null;
  /** Somebody else's claim, which stands in the way. */
  readonly against: Account['next'];
  /** What they asked ran out, so nobody can sign it any more. */
  readonly over: boolean;
}
/**
 * The key that they asked for got the account, and another one has it now: an heir, or a key after it. What was asked is over then, and "yours" would be
 * untrue. A request of a later day is a new one.
 */
export const movedOn = (account: Account, asked: Request | null): boolean =>
  !!asked &&
  !same(account.owner, asked.newKey) &&
  !account.next?.yours &&
  account.happened.some(
    (one) => one.what === 'taken' && same(one.who ?? null, asked.newKey) && one.at >= (asked.until - ASKED_FOR * DAY) * 1000,
  );
/** Days. So long a request is good at most (`asksUntil` in `live/protected`). */
const ASKED_FOR = 6;
/** Friends named a key that isn't theirs: they were fooled, or it isn't known here that it is. Until it is, it is never taken for the person's own. */
export const claimAgainst = ({ next }: Account): Account['next'] => (next?.by === 'guardians' && !next.yours ? next : null);
/** Only so many friends overrule a claim that stands, whatever became of the old key. Once theirs is in, it still goes by those numbers. */
export const wayOf = (old: Old, account: Account | null): Old =>
  account && (claimAgainst(account) || (account.next?.by === 'guardians' && account.next.overrules)) ? 'taken' : old;
export function whereOf(said: Old, account: Account, offer: Offer, asked: Asked | null, hasKey: boolean): Where {
  const old = wayOf(said, account),
    against = claimAgainst(account),
    claim = account.next?.by === 'guardians' && !against ? account.next : null,
    // One that is in counts, also when another device of theirs made it. One that whoever has the old key can still stop is no way out from them.
    mine = claim && (old === 'lost' || claim.overrules || account.now >= claim.from) ? claim : null,
    needed = old === 'taken' ? account.overrule : account.need,
    over = !mine && !!asked?.over && asked.over !== 'settled',
    signed = mine ? needed : over ? 0 : (asked?.signed.length ?? 0);
  return {
    against,
    over,
    needed,
    signed,
    waits: offer.waits[DAYS[old].wait],
    opens: mine?.from ?? null,
    step: mine ? (account.now >= mine.from ? 'take' : 'wait') : !hasKey ? 'key' : signed < needed || over ? 'friends' : 'hand in',
  };
}
const againstWords = (it: Where, account: Account): string =>
  `Friends of yours named the key ${short(it.against!.key)}, and it isn’t one we know as yours. ${
    account.now >= it.against!.from ? 'It can take the account over now' : `From ${at(it.against!.from)} it can take the account over`
  }${it.needed > 0 ? `, unless ${it.needed} friends sign for your new key before that.` : '. You gave your main key the last word, so only that key can stop it.'}`;
/** From then on all of it can leave, if the friends haven't signed. What waits already says exactly when; else it is the whole wait, from now. */
const lateOf = (account: Account, offer: Offer): { at: number | null; words: string } => {
  const first = account.waiting.map((one) => one.from).sort((a, b) => a - b)[0];
  return first === undefined ? { at: null, words: `in ${long(offer.waits.slow)}` } : { at: first, words: `on ${at(first)}` };
};
const saysOf = (it: Where, all: number): string =>
  it.against && it.signed === 0
    ? 'Somebody else is taking your account'
    : it.step === 'take'
      ? 'It is yours again'
      : it.step === 'wait'
        ? 'Nothing leaves any more'
        : it.step === 'hand in'
          ? 'Enough of them signed'
          : it.signed === 0
            ? it.needed === all
              ? `All ${FEW[all]?.toLowerCase() ?? all} of your friends have to sign`
              : `${FEW[it.needed] ?? it.needed} of your ${FEW[all]?.toLowerCase() ?? all} friends have to sign`
            : `${FEW[it.needed - it.signed] ?? it.needed - it.signed} more ${it.needed - it.signed === 1 ? 'friend has' : 'friends have'} to sign`;

/** Days that are over, of those in which nothing leaves. */
const pastOf = (it: Where, now: number): number =>
  it.opens === null ? 0 : Math.max(0, Math.floor((now - it.opens) / (DAY * 1000) + it.waits / DAY));
/** Whole dollars where there are no cents, and every cent where there are. */
export const sum = (of: Dec | null): string =>
  of === null ? 'an unknown amount' : cash(of, false, cmp(of, round(of, 0, 'floor')) === 0 ? 0 : 2);
const FEW = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];

/** The big picture on the Mac: from today until it is theirs again, with what can leave on the way. */
export function Road({
  old,
  account,
  offer,
  asked,
  hasKey,
}: {
  old: Old;
  account: Account;
  offer: Offer;
  asked: Asked | null;
  hasKey: boolean;
}): JSX.Element {
  const it = whereOf(old, account, offer, asked, hasKey),
    way = wayOf(old, account),
    days = Math.max(1, Math.round(it.waits / DAY)),
    past = pastOf(it, account.now);
  return (
    <div className="k-road-room">
      <div className="k-say">
        <small>{DAYS[old].title}</small>
        <h1>{saysOf(it, account.guardians.length)}</h1>
        <p>
          {it.against
            ? againstWords(it, account)
            : it.opens === null
              ? old === 'taken'
                ? `Whoever has your key can take ${sum(account.byMainKey.aDay)} a day, and everything ${lateOf(account, offer).words}, unless ${it.needed} friends have signed before. From then on nothing leaves for ${long(it.waits)}, and that key can’t stop it.`
                : `Until ${it.needed} of ${account.guardians.length} have signed, everything stays as it is. Then nothing leaves for ${long(it.waits)}, so that there is time to stop somebody who shouldn’t do this.`
              : `By no key, not even theirs. It opens for your new key on ${at(it.opens)}.`}
        </p>
      </div>
      <div
        className="k-road"
        role="img"
        aria-label={`First ${it.needed} friends sign, ${it.signed} have. Then nothing leaves for ${long(it.waits)}. Then it is yours.`}
        style={{ '--days': days } as CSSProperties}
      >
        <div className={`k-open ${way}`}>
          <span className="k-top">
            <b>
              {it.against ? 'Their key comes in' : old === 'taken' ? `${sum(account.byMainKey.aDay)} a day can leave` : 'Nothing changes'}
            </b>
            <small>until your friends have signed</small>
          </span>
          <span className="k-line">
            {Array.from({ length: it.needed }, (_, i) => (
              <i key={i} className={i < it.signed ? 'in' : ''}>
                {i < it.signed ? <Mark of="check" /> : null}
              </i>
            ))}
          </span>
          <span className="k-under">
            {it.signed} of {it.needed} signed
            {it.against ? (
              <span className="k-late">, theirs from {at(it.against.from)}</span>
            ) : old === 'taken' && it.opens === null ? (
              <span className="k-late">, all of it can leave {lateOf(account, offer).words}</span>
            ) : null}
          </span>
        </div>
        <div className={`k-shut${it.opens === null ? '' : ' on'}`}>
          <span className="k-top">
            <b>Nothing leaves</b>
            <small>{long(it.waits)}, by any key</small>
          </span>
          <span className="k-line">
            {Array.from({ length: days }, (_, i) => (
              <i key={i} className={i < past ? 'past' : ''} />
            ))}
          </span>
          <span className="k-under k-nights">
            {Array.from({ length: days }, (_, i) => (
              <small key={i}>{i === 0 || i === days - 1 || days < 8 || (i + 1) % 7 === 0 ? i + 1 : ''}</small>
            ))}
          </span>
        </div>
        <div className={`k-yours${it.step === 'take' ? ' on' : ''}`}>
          <span className="k-top">
            <b>Yours</b>
            <small>{it.opens === null ? 'with a new key' : dateWords(it.opens, { day: 'numeric', month: 'short' })}</small>
          </span>
          <span className="k-line">
            <i />
          </span>
          <span className="k-under">{sum(account.inside)}</span>
        </div>
      </div>
      <div>
        <h2 className="k-head">Whom to call</h2>
        <Circle account={account} asked={asked} />
      </div>
      <ul className="k-facts">
        {(it.against
          ? [
              ['Nothing leaves now', 'While a claim stands, no key moves anything. That holds for theirs too.'],
              [
                'More friends overrule it',
                `${it.needed} of ${account.guardians.length} together count for more than the ones who signed for it.`,
              ],
              ['Call your friends today', 'Somebody told them it was you. Ask each of them whom they spoke to.'],
            ]
          : old === 'taken'
            ? [
                [
                  'It can’t take everything at once',
                  `${sum(account.byMainKey.aDay)} a day is the most, and whatever is bigger waits ${long(offer.waits.slow)}.`,
                ],
                ['It can’t stop your friends', `Once ${it.needed} of them have signed, the key they stole has no say in it.`],
                [
                  'It can’t swap your friends',
                  `Other friends or a higher limit wait ${long(offer.waits.slow)} too, and end when yours have signed.`,
                ],
              ]
            : [
                ...(account.everyday === null
                  ? []
                  : [
                      [
                        'Your everyday wallet goes on',
                        `It still pays, up to ${sum(account.byMainKey.aDay)} a day, until your friends have signed.`,
                      ],
                    ]),
                [
                  'No friend can do it alone',
                  `It takes ${it.needed} of ${account.guardians.length}, and none of them ever sees a key of yours.`,
                ],
                ['Did you find the old key?', 'Then that key stops this, and the account stays yours.'],
              ]
        ).map(([name, words]) => (
          <li key={name}>
            <b>{name}</b>
            {words}
          </li>
        ))}
      </ul>
    </div>
  );
}
/** The friends, one beside the other: who said yes, and whom to call. */
export function Circle({ account, asked }: { account: Account; asked: Asked | null }): JSX.Element {
  return (
    <ul className="k-circle">
      {account.guardians.map((one) => {
        const yes = !!asked?.signed.some((it) => it.address === one.address);
        return (
          <li key={one.address} className={yes ? 'yes' : ''}>
            <Mark of={yes ? 'check' : 'person'} />
            <span>
              {one.name ?? short(one.address)}
              <small>{yes ? 'signed' : one.name ? short(one.address) : 'not yet'}</small>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** What to do now. On the Mac beside the picture, on the phone the whole sheet. */
export function Rescue({
  old,
  of,
  picked,
  phone,
  go,
}: {
  old: Old;
  picked: Picked;
  /** The account, where the link that led here says it. */ of?: string | undefined;
  phone?: boolean;
  go(act: Act): void;
}): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    { account, all, pick, unread } = picked,
    key = useKnown(part?.key) ?? null,
    mine = requestFor(useKnown(part?.mine), account),
    [said, say] = useState<Refused | ProtectedOutcome | null>(null),
    [busy, setBusy] = useState(false);
  const work = async (go: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await go();
    setBusy(false);
    if (typeof out === 'object' && out !== null && ('refused' in out || 'result' in out)) say(out as Refused | ProtectedOutcome);
  };
  const press = async (order: ProtectedOrder): Promise<Refused | ProtectedOutcome> => {
    const seen = await part!.review(order);
    return 'refused' in seen ? seen : part!.send(seen);
  };
  if (!part || !offer) return <p className="y-say">{unread ?? 'It isn’t offered here.'}</p>;
  if (!account)
    return (
      <Unknown
        first={addressIn(of) ?? ''}
        unread={unread}
        which={<Which {...picked} />}
        follow={(it) => work(async () => ((out) => (out === true ? pick(it) : out))(await part.follow(it)))}
        said={said}
        busy={busy}
      />
    );
  return (
    <Steps
      key={account.address}
      {...{ old, phone: phone ?? false, offer, account, all, mine, said, busy, part, go }}
      held={key}
      work={work}
      press={press}
      which={<Which {...picked} />}
      another={() => pick(null)}
    />
  );
}
function Unknown({
  first,
  unread,
  which,
  follow,
  said,
  busy,
}: {
  first: string;
  unread: string | null;
  /** Those that are known here, also the one that its key has just brought. */ which: JSX.Element;
  follow(address: string): Promise<void>;
  said: Refused | ProtectedOutcome | null;
  busy: boolean;
}): JSX.Element {
  const [address, set] = useState(first),
    /** Whoever opens the link that is meant for their friend. One that is only on their list may well be their own, and this page is the way back to it. */
    friend = useKnown(usePlug().protected?.helps)?.find(
      ({ who, guardian, heir }) => (guardian || heir) && same(who.address, address.trim()),
    );
  return (
    <div className="k-set">
      {which}
      {unread ? <p className="y-say">{unread}</p> : null}
      <p className="y-lead">
        {first
          ? 'This is the account your link names. Go on if it is yours.'
          : 'Which account is it? A friend can send you its link: it stands in their app under “People you help”.'}
      </p>
      <input
        className="k-field"
        value={address}
        onChange={(e) => set(e.target.value)}
        placeholder="0x…"
        aria-label="The address of your protected account"
        spellCheck={false}
      />
      {friend ? (
        <p className="y-wrong">
          This is the account of {friend.who.name ?? 'a friend'}, whom you help. This page is for them: send them the link instead.
        </p>
      ) : null}
      {said ? <Heard of={said} /> : null}
      <Press off={busy || !address.trim() || !!friend} press={() => void follow(address.trim())}>
        Go on
      </Press>
      <p className="y-say">Or do you still have its main key? Then nobody has to bring you back.</p>
      <FindKey account={null} />
    </div>
  );
}
function Steps({
  old,
  phone,
  offer,
  account,
  all,
  held,
  mine,
  said,
  busy,
  part,
  work,
  press,
  go,
  which,
  another,
}: {
  old: Old;
  phone: boolean;
  offer: Offer;
  account: Account;
  all: SomeRead<Account>;
  held: MainKey | null;
  mine: Request | null;
  said: Refused | ProtectedOutcome | null;
  busy: boolean;
  part: NonNullable<ReturnType<typeof usePlug>['protected']>;
  work(go: () => Promise<unknown>): Promise<void>;
  press(order: ProtectedOrder): Promise<Refused | ProtectedOutcome>;
  go(act: Act): void;
  which: JSX.Element;
  /** It is one that isn't in the list. */ another(): void;
}): JSX.Element {
  const way = wayOf(old, account),
    asked = useKnown(mine ? part.asked(mine) : undefined) ?? null,
    fresh = !!held && (held.address === mine?.newKey || account.key === 'next'),
    it = whereOf(old, account, offer, asked, !!mine),
    [sent, copy] = useState(false),
    [isAnew, askAnew] = useState(false),
    to = mine ? linkTo(mine) : '',
    /** The new key was about to take it. */ taking = useRef(false),
    /** The same key gives these their orders too, so it is lost or stolen for them as well. */
    also = [...all.filter((one) => one !== account && same(one.owner, account.owner) && !one.next?.yours)],
    has = account.key === 'main' && !account.next,
    /** Whether the step itself asks for a key that is here already. Else it stands below: the old one stops all of this. */
    finds = it.against && it.needed === 0 ? true : it.step === 'key' ? !held : it.step === 'take' && !fresh;
  // It is theirs again: from here on they see the account, and not the first step of a bad day that is over.
  useEffect(() => {
    if (taking.current && has) go({ do: 'kept money', id: account.address });
    taking.current = it.step === 'take';
  });
  if (!isAnew && !has && movedOn(account, mine))
    return (
      <div className="k-set k-rescue">
        {which}
        <p className="y-lead">
          This account has another main key now, {short(account.owner)}. The key your friends signed for had it before, and doesn’t open it
          any more.
        </p>
        <p className="y-say">If that was your heir or a key of yours, there is nothing to do here. If it was neither, call your friends.</p>
        <Press off={busy} press={() => void work(async () => (askAnew(true), part.ask(account.address, way)))}>
          Ask my friends again
        </Press>
        <Press quiet small press={another}>
          It is about another account
        </Press>
        {said ? <Heard of={said} /> : null}
      </div>
    );
  // The key they lost is found, or the new one has taken it already. Friends can't do more for them then.
  if (has && (old === 'lost' || taking.current))
    return (
      <div className="k-set k-rescue">
        {which}
        <p className="y-lead">Your main key is on this device, and the account listens to it. Nothing is lost.</p>
        <Press press={() => go({ do: 'kept money', id: account.address })}>See your protected money</Press>
        <Press quiet small press={another}>
          It is about another account
        </Press>
      </div>
    );
  return (
    <div className="k-set k-rescue">
      {which}
      {phone ? <Tally it={it} old={old} account={account} /> : null}
      <Unwarned account={account} />
      {it.step === 'key' || it.step === 'friends' || it.step === 'hand in' ? <ByItself offer={offer} /> : null}
      {it.against ? (
        <div className="k-warn" role="alert">
          <p>
            <b>This claim isn’t yours</b>
            {againstWords(it, account)} If you made that key yourself on another device, go on there.
          </p>
          {account.key === 'main' || account.key === 'wallet' ? (
            <Press press={() => go({ do: 'kept money', id: account.address })}>
              {it.against.overrules ? 'See how your key and a friend stop it' : 'Stop it with my main key'}
            </Press>
          ) : null}
          {it.needed > 0 && it.signed === 0 ? <p>Whatever friends signed before this claim came in doesn’t count any more.</p> : null}
        </div>
      ) : old === 'taken' && it.opens === null && account.restsUntil === null ? (
        <Meanwhile
          account={account}
          offer={offer}
          off={busy}
          shut={account.key === 'main' ? () => work(() => shutAll(all, press)) : null}
        />
      ) : null}
      {it.against && it.needed === 0 ? (
        account.key === 'main' || account.key === 'wallet' ? null : (
          <FindKey account={account} />
        )
      ) : it.step === 'key' ? (
        <>
          <p className="y-lead">
            {phone ? 'First a new main key on this phone.' : 'First a new main key, on the phone you have now.'} The old one stops counting
            once your friends have brought you back.
          </p>
          {phone ? (
            <Press
              off={busy}
              press={() =>
                void work(async () =>
                  held && account.key !== 'main'
                    ? part.ask(account.address, way)
                    : ((made) => ('refused' in made ? made : part.ask(account.address, way)))(await part.makeKey()),
                )
              }
            >
              {busy ? 'Your phone asks you…' : held && account.key !== 'main' ? 'Ask my friends' : 'Make a new main key'}
            </Press>
          ) : (
            <Square of={linkBad(old === 'lost' ? 'key lost' : 'key taken', account.address)} label="A code that opens this on your phone" />
          )}
          {held ? null : (
            <>
              <p className="y-say">
                Did you make one on this device already? Then go on with that one: your friends may have signed for it.
              </p>
              <FindKey account={null} />
            </>
          )}
        </>
      ) : it.over ? (
        <>
          <p className="y-lead">
            What you asked your friends ran out{mine ? ` on ${at(mine.until * 1000)}` : ''}, and nobody can sign it any more. Ask them
            again: your new key stays the same, and your link is a new one.
          </p>
          <Press off={busy} press={() => void work(() => part.ask(account.address, way))}>
            {busy ? 'One moment…' : 'Ask them again'}
          </Press>
        </>
      ) : it.step === 'friends' && !(asked && mine) ? (
        <p className="y-say">Reading who has signed…</p>
      ) : it.step === 'friends' && asked && mine ? (
        <>
          <p className="y-lead">
            Call them. Each opens your link, and you read these letters to each other. If one letter differs, they mustn’t sign.
          </p>
          <Letters of={asked.letters} />
          {phone ? <Circle account={account} asked={asked} /> : null}
          <Press
            press={() =>
              void (phone && navigator.share ? navigator.share({ url: to }) : navigator.clipboard.writeText(to)).then(
                () => copy(true),
                () => undefined,
              )
            }
          >
            {sent ? 'Your link went out' : phone ? 'Send my link' : 'Copy my link'}
          </Press>
          <p className="y-say">Good until {at(mine.until * 1000)}. After that you ask them again.</p>
        </>
      ) : it.step === 'hand in' ? (
        <>
          <p className="y-lead">
            Hand it in now. From then on nothing leaves for {long(it.waits)}
            {way === 'taken' ? ', and the old key can’t stop it alone' : ''}.
          </p>
          {phone ? <Circle account={account} asked={asked} /> : null}
          <Order order={{ do: 'bring back', account: account.address }} look="Hand it in" hold="Hold to hand it in" phone={phone} />
        </>
      ) : it.step === 'wait' ? (
        <p className="y-lead">
          {fresh
            ? `You have nothing to do until ${at(it.opens!)}. Keep this device: your new main key is on it.`
            : `Open it on the phone with your new key on ${at(it.opens!)}. That key isn’t on this device.`}
        </p>
      ) : (
        <>
          <p className="y-lead">
            It opens for your new key now. Say once more who your friends are and what may leave in a day: nothing from before counts any
            more.
          </p>
          {fresh ? (
            <Setting
              offer={offer}
              start={startFrom(account, offer)}
              take={{ account: account.address, as: 'new key' }}
              phone={phone}
              done={() => go({ do: 'kept money', id: account.address })}
            />
          ) : (
            <>
              <p className="y-say">Go on with the phone that has your new key. In this browser it isn’t known.</p>
              <FindKey account={account} />
            </>
          )}
        </>
      )}
      {said ? <Heard of={said} /> : null}
      {also.length ? (
        <p className="y-say">
          That key holds {also.map(({ name }) => name ?? 'your account').join(' and ')} too. Do the same for{' '}
          {also.length === 1 ? 'that one' : 'each of them'}: its own friends sign.
        </p>
      ) : null}
      {finds || account.key === 'main' || account.key === 'next' ? null : <FindKey account={account} small />}
      <Press quiet small press={another}>
        It is about another account
      </Press>
    </div>
  );
}
/** Every limit to nothing, in every account this main key holds: whoever has it has it for all of them. It counts at once. One that is refused leaves the others to be shut, and it is what they hear. */
async function shutAll(
  accounts: SomeRead<Account>,
  press: (order: ProtectedOrder) => Promise<Refused | ProtectedOutcome>,
): Promise<Refused | ProtectedOutcome> {
  let wrong: Refused | ProtectedOutcome | null = null;
  const all = accounts.flatMap((of) => (of.key === 'main' ? of.coins.map(({ asset }) => ({ account: of.address, asset })) : []));
  for (const coin of all) {
    const out = await press({ do: 'limit', ...coin, aDay: '0', perPayee: '0' });
    // Without an answer the next one would take the place of this one.
    if ('result' in out && out.result === 'unanswered') return out;
    if ('refused' in out || out.result !== 'done') wrong ??= out;
  }
  return wrong ?? { result: 'done', words: 'Nothing leaves by the limit any more.' };
}
export const Letters = ({ of }: { of: string }): JSX.Element => (
  <p className="k-letters" aria-label={of.replaceAll('-', '').split('').join(' ')}>
    {of.split('-').map((four, i) => (
      <span key={i}>{four}</span>
    ))}
  </p>
);
/** What that key can still do, in the order in which it hurts. */
function Meanwhile({
  account,
  offer,
  shut,
  off,
}: {
  account: Account;
  offer: Offer;
  off: boolean;
  /** With their own copy of the key. */ shut: (() => void) | null;
}): JSX.Element {
  const late = lateOf(account, offer);
  return (
    <ul className="k-mean">
      <li className="now">
        <b>{sum(account.byMainKey.today)}</b>
        <span>can leave today, and {sum(account.byMainKey.aDay)} every day after until your friends have signed</span>
      </li>
      <li className="now">
        <b>{late.at === null ? long(offer.waits.slow) : dateWords(late.at, { day: 'numeric', month: 'short' })}</b>
        <span>
          {late.at === null
            ? 'is all the time you have. After that everything can leave'
            : `, ${timeWords(late.at, { hour: '2-digit', minute: '2-digit' })}: then everything can leave`}
          , unless {account.overrule} friends have signed
        </span>
      </li>
      {shut ? (
        <li>
          <Press off={off} press={shut}>
            Let nothing out any more
          </Press>
        </li>
      ) : null}
    </ul>
  );
}
/** The road for a thumb's width: the same three parts, standing over the steps. */
function Tally({ it, old, account }: { it: Where; old: Old; account: Account }): JSX.Element {
  return (
    <div className="k-tally">
      <h1>{saysOf(it, account.guardians.length)}</h1>
      <span className="k-thin" aria-hidden>
        <span className={old}>
          {Array.from({ length: it.needed }, (_, i) => (
            <i key={i} className={i < it.signed ? 'in' : ''} />
          ))}
        </span>
        <span className="k-rest">
          {Array.from({ length: Math.round(it.waits / DAY) }, (_, i) => (
            <i key={i} className={i < pastOf(it, account.now) ? 'past' : ''} />
          ))}
        </span>
        <b />
      </span>
      <p>
        <span>
          {it.signed} of {it.needed} signed
        </span>
        <span>{long(it.waits)} nothing leaves</span>
        <span>{sum(account.inside)} yours</span>
      </p>
    </div>
  );
}
