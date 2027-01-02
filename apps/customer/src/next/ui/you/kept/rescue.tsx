/**
 * The two bad days: the main key is lost, or somebody else has it. Both go the same way, a new key and enough friends who say it is you, and differ in
 * how many and how long. So it is one flow, and what it says of the other day stands in `DAYS`.
 */
import type { SomeRead } from '../../../base/known.ts';
import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react';
import { cmp, round } from '../../../base/dec.ts';
import type { Dec, Refused } from '../../../plug.ts';
import type { Account, Asked, MainKey, Offer, ProtectedOrder, ProtectedOutcome, Request } from '../../../plug/protected.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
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
export const DAYS: Readonly<Record<Old, { title: string; head: string; wait: 'recovery' | 'overrule' }>> = {
  lost: { title: 'I lost my main key', head: 'Your friends recover the account', wait: 'recovery' },
  taken: { title: 'Somebody else has my main key', head: 'Your friends can lock them out', wait: 'overrule' },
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
  `Your friends signed for key ${short(it.against!.key)}, which we don’t know as yours. ${
    account.now >= it.against!.from ? 'It can take over the account now' : `From ${at(it.against!.from)} it can take over the account`
  }${it.needed > 0 ? `, unless ${it.needed} friends sign for your new key before that.` : '. Your settings give the main key the final say, so only that key can stop it.'}`;
/** From then on all of it can leave, if the friends haven't signed. What waits already says exactly when; else it is the whole wait, from now. */
const lateOf = (account: Account, offer: Offer): { at: number | null; words: string } => {
  const first = account.waiting.map((one) => one.from).sort((a, b) => a - b)[0];
  return first === undefined ? { at: null, words: `in ${long(offer.waits.slow)}` } : { at: first, words: `on ${at(first)}` };
};
const saysOf = (it: Where, all: number): string =>
  it.against && it.signed === 0
    ? 'Someone else has claimed your account'
    : it.step === 'take'
      ? 'It is yours again'
      : it.step === 'wait'
        ? 'Withdrawals are blocked'
        : it.step === 'hand in'
          ? 'Enough friends signed'
          : it.signed === 0
            ? it.needed === all
              ? `All ${FEW[all]?.toLowerCase() ?? all} of your friends must sign`
              : `${FEW[it.needed] ?? it.needed} of your ${FEW[all]?.toLowerCase() ?? all} friends must sign`
            : `${FEW[it.needed - it.signed] ?? it.needed - it.signed} more ${it.needed - it.signed === 1 ? 'friend' : 'friends'} must sign`;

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
                ? `Anyone with your key can withdraw ${sum(account.byMainKey.aDay)} a day, and everything ${lateOf(account, offer).words}, unless ${it.needed} friends sign before then. Once they have, withdrawals are blocked for ${long(it.waits)}, and that key can’t stop it.`
                : `Until ${it.needed} of ${account.guardians.length} have signed, nothing changes. Then withdrawals are blocked for ${long(it.waits)}, so there is time to stop a false claim.`
              : `For every key, including the old one. Your new key can take over on ${at(it.opens)}.`}
        </p>
      </div>
      <div
        className="k-road"
        role="img"
        aria-label={`First ${it.needed} friends sign, ${it.signed} have. Then withdrawals are blocked for ${long(it.waits)}. Then it is yours.`}
        style={{ '--days': days } as CSSProperties}
      >
        <div className={`k-open ${way}`}>
          <span className="k-top">
            <b>
              {it.against
                ? 'Their key is pending'
                : old === 'taken'
                  ? `${sum(account.byMainKey.aDay)} a day can be withdrawn`
                  : 'Nothing changes'}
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
              <span className="k-late">, everything can be withdrawn {lateOf(account, offer).words}</span>
            ) : null}
          </span>
        </div>
        <div className={`k-shut${it.opens === null ? '' : ' on'}`}>
          <span className="k-top">
            <b>Withdrawals blocked</b>
            <small>{long(it.waits)}, for every key</small>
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
        <h2 className="k-head">Friends to call</h2>
        <Circle account={account} asked={asked} />
      </div>
      <ul className="k-facts">
        {(it.against
          ? [
              ['Withdrawals are blocked', 'No key can withdraw while a claim is pending. That includes theirs.'],
              ['More friends can overrule it', `${it.needed} of ${account.guardians.length} together overrule the ones who signed for it.`],
              ['Call your friends today', 'They may have been deceived. Ask each of them who they spoke to.'],
            ]
          : old === 'taken'
            ? [
                [
                  'The stolen key can’t withdraw everything at once',
                  `${sum(account.byMainKey.aDay)} a day at most. Larger withdrawals wait ${long(offer.waits.slow)}.`,
                ],
                ...(offer.waits.agreed === undefined
                  ? []
                  : [
                      [
                        'Your friends must agree to nothing',
                        `Once one of them agrees to what the thief requested, it waits only ${long(offer.waits.agreed)}.`,
                      ],
                    ]),
                ['It can’t stop your friends', `Once ${it.needed} of them have signed, the stolen key can’t block the recovery.`],
                [
                  'It can’t replace your friends in time',
                  `New friends or a higher limit also wait ${long(offer.waits.slow)}, and are cancelled once your friends have signed.`,
                ],
              ]
            : [
                ...(account.everyday === null
                  ? []
                  : [
                      [
                        'Your everyday wallet still works',
                        `It can withdraw up to ${sum(account.byMainKey.aDay)} a day until your friends have signed.`,
                      ],
                    ]),
                [
                  'No friend can do this alone',
                  `It takes ${it.needed} of ${account.guardians.length}, and none of them ever sees your keys.`,
                ],
                ['Found the old key?', 'It can stop this. The account stays yours.'],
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
  if (!part || !offer) return <p className="y-say">{unread ?? 'Not available here.'}</p>;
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
          ? 'This is the account from your link. Continue if it is yours.'
          : 'Which account is it? A friend can send you its link from “People you help” in their app.'}
      </p>
      <input
        className="k-field"
        value={address}
        onChange={(e) => set(e.target.value)}
        placeholder="0x…"
        aria-label="Address of your protected account"
        spellCheck={false}
      />
      {friend ? (
        <p className="y-wrong">
          This is the account of {friend.who.name ?? 'a friend'}, whom you help. This page is for them. Send them the link instead.
        </p>
      ) : null}
      {said ? <Heard of={said} /> : null}
      <Press off={busy || !address.trim() || !!friend} press={() => void follow(address.trim())}>
        Continue
      </Press>
      <p className="y-say">Still have its main key? Connect it. No recovery needed.</p>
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
          This account now has another main key, {short(account.owner)}. The key your friends signed for no longer controls it.
        </p>
        <p className="y-say">If that is your heir or your own key, nothing to do. If not, call your friends.</p>
        <Press off={busy} press={() => void work(async () => (askAnew(true), part.ask(account.address, way)))}>
          Ask my friends again
        </Press>
        <Press quiet small press={another}>
          Choose another account
        </Press>
        {said ? <Heard of={said} /> : null}
      </div>
    );
  // The key they lost is found, or the new one has taken it already. Friends can't do more for them then.
  if (has && (old === 'lost' || taking.current))
    return (
      <div className="k-set k-rescue">
        {which}
        <p className="y-lead">Your main key is on this device and controls the account. Nothing is lost.</p>
        <Press press={() => go({ do: 'kept money', id: account.address })}>See your protected money</Press>
        <Press quiet small press={another}>
          Choose another account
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
            {againstWords(it, account)} If you created that key yourself on another device, continue there.
          </p>
          {account.key === 'main' || account.key === 'wallet' ? (
            <Press press={() => go({ do: 'kept money', id: account.address })}>
              {it.against.overrules ? 'Stop it with my key and a friend' : 'Stop it with my main key'}
            </Press>
          ) : null}
          {it.needed > 0 && it.signed === 0 ? <p>Signatures from before this claim no longer count.</p> : null}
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
            {phone ? 'First create a new main key on this phone.' : 'First create a new main key on your current phone.'} The old one stops
            working once the account is recovered.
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
              {busy ? 'Your phone asks you…' : held && account.key !== 'main' ? 'Ask my friends' : 'Create new main key'}
            </Press>
          ) : (
            <Square of={linkBad(old === 'lost' ? 'key lost' : 'key taken', account.address)} label="A code that opens this on your phone" />
          )}
          {held ? null : (
            <>
              <p className="y-say">Already created one on this device? Use that one. Your friends may have signed for it.</p>
              <FindKey account={null} />
            </>
          )}
        </>
      ) : it.over ? (
        <>
          <p className="y-lead">
            Your request expired{mine ? ` on ${at(mine.until * 1000)}` : ''} and can’t be signed anymore. Ask your friends again. Your new
            key stays the same, but the link is new.
          </p>
          <Press off={busy} press={() => void work(() => part.ask(account.address, way))}>
            {busy ? 'Loading…' : 'Ask them again'}
          </Press>
        </>
      ) : it.step === 'friends' && !(asked && mine) ? (
        <p className="y-say">Reading who has signed…</p>
      ) : it.step === 'friends' && asked && mine ? (
        <>
          <p className="y-lead">
            Call each friend. They open your link, and you read these letters to each other. If any letter differs, they must not sign.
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
            {sent ? 'Link shared' : phone ? 'Send my link' : 'Copy my link'}
          </Press>
          <p className="y-say">Good until {at(mine.until * 1000)}. After that, ask them again.</p>
        </>
      ) : it.step === 'hand in' ? (
        <>
          <p className="y-lead">
            Submit it now. Withdrawals are then blocked for {long(it.waits)}
            {way === 'taken' ? ', and the old key can’t stop it alone' : ''}.
          </p>
          {phone ? <Circle account={account} asked={asked} /> : null}
          <Order order={{ do: 'bring back', account: account.address }} look="Submit claim" hold="Hold to submit claim" phone={phone} />
        </>
      ) : it.step === 'wait' ? (
        <p className="y-lead">
          {fresh
            ? `Nothing to do until ${at(it.opens!)}. Keep this device: your new main key is on it.`
            : `Open it on the phone with your new key on ${at(it.opens!)}. That key isn’t on this device.`}
        </p>
      ) : (
        <>
          <p className="y-lead">
            Your new key can take over now. Set your friends and daily limit again. Earlier settings no longer apply.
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
              <p className="y-say">Continue on the phone with your new key. This browser doesn’t know it.</p>
              <FindKey account={account} />
            </>
          )}
        </>
      )}
      {said ? <Heard of={said} /> : null}
      {also.length ? (
        <p className="y-say">
          That key also controls {also.map(({ name }) => name ?? 'your account').join(' and ')}. Do the same for{' '}
          {also.length === 1 ? 'that one' : 'each of them'}, with its own friends.
        </p>
      ) : null}
      {finds || account.key === 'main' || account.key === 'next' ? null : <FindKey account={account} small />}
      <Press quiet small press={another}>
        Choose another account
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
  return wrong ?? { result: 'done', words: 'Daily limit set to zero. No withdrawals within the limit.' };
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
        <span>can be withdrawn today, and {sum(account.byMainKey.aDay)} each day after, until your friends have signed</span>
      </li>
      <li className="now">
        <b>{late.at === null ? long(offer.waits.slow) : dateWords(late.at, { day: 'numeric', month: 'short' })}</b>
        <span>
          {late.at === null
            ? 'left. After that everything can be withdrawn'
            : `, ${timeWords(late.at, { hour: '2-digit', minute: '2-digit' })}: then everything can be withdrawn`}
          , unless {account.overrule} friends have signed
        </span>
      </li>
      {shut ? (
        <li>
          <Press off={off} press={shut}>
            Set daily limits to zero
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
        <span>{long(it.waits)} blocked</span>
        <span>{sum(account.inside)} yours</span>
      </p>
    </div>
  );
}
