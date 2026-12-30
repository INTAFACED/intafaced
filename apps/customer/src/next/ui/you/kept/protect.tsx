/** Setting it up. On the Mac somebody tries it out and takes it along to their phone. There the main key is made, and there it stays. */
import { useMemo, useState, type JSX } from 'react';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Dec, Refused } from '../../../plug.ts';
import type { Account, MainKey, Offer, ProtectedOrder, Someone } from '../../../plug/protected.ts';
import { Mark, Press } from '../bits.tsx';
import { squareCode } from '../qr.ts';
import { Ends } from './ends.tsx';
import { long, proposed, type Choice } from './ends.ts';
import { Heard, Order } from './order.tsx';

export const DAILY: readonly Dec[] = ['200', '500', '2000'],
  MANY: readonly number[] = [3, 4, 5, 7];
export const first = (friends = 5, dollarsADay: Dec = '500'): Choice => ({ dollarsADay, friends, ...proposed(friends) });

export function Square({ of, label }: { of: string; label: string }): JSX.Element | null {
  const rows = useMemo(() => squareCode(of), [of]);
  if (!rows) return null;
  const d = rows.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return (
    <svg
      className="k-square"
      viewBox={`-2 -2 ${rows.length + 4} ${rows.length + 4}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
    >
      <path d={d} />
    </svg>
  );
}
function Chips<T extends string | number>({
  all,
  on,
  set,
  say,
  label,
}: {
  all: readonly T[];
  on: T;
  set(one: T): void;
  say(one: T): string;
  label: string;
}) {
  return (
    <span className="lens k-chips" role="group" aria-label={label}>
      {all.map((one) => (
        <button key={one} type="button" aria-pressed={one === on} className={one === on ? 'on' : ''} onClick={() => set(one)}>
          {say(one)}
        </button>
      ))}
    </span>
  );
}
/** What it doesn't cover stands beside what it does, always. */
export const NotCovered = (): JSX.Element => (
  <ul className="k-not">
    <li>
      <b>Not covered:</b> money in trading, and what lies in your everyday wallet itself.
    </li>
    <li>
      <b>Not checked:</b> no expert from outside has looked at the contract yet.
    </li>
  </ul>
);

/** The Mac's left side: the sentence, the choice, and what it means for every bad day. */
export function Trying({ offer, choice, set }: { offer: Offer; choice: Choice; set(to: Choice): void }): JSX.Element {
  return (
    <div className="k-try">
      <div className="k-say">
        <h1>A stolen everyday key gets {cash(choice.dollarsADay, false, 0)} a day, not everything</h1>
        <p>
          Your money moves to an address of its own with two keys. The everyday one pays, up to your limit. The main one stays on your
          phone. If you lose it, your friends bring you back.
        </p>
      </div>
      <div className="k-choose">
        <label>
          <small>A day out of it</small>
          <Chips
            all={DAILY}
            on={choice.dollarsADay ?? ''}
            set={(dollarsADay) => set({ ...choice, dollarsADay })}
            say={(x) => cash(x, false, 0)}
            label="Dollars a day"
          />
        </label>
        <label>
          <small>Friends who bring you back</small>
          <Chips
            all={MANY}
            on={choice.friends}
            set={(friends) => set({ ...choice, friends, ...proposed(friends) })}
            say={String}
            label="Friends"
          />
        </label>
      </div>
      <Ends of={choice} waits={offer.waits} />
      <NotCovered />
    </div>
  );
}
/** The Mac's right side: it goes on on the phone. */
export function OnPhone({ link }: { link: string }): JSX.Element {
  return (
    <div className="y-form k-phone">
      <p className="y-lead">Go on with your phone. Your main key is made there and never touches this computer.</p>
      <Square of={link} label="A code that opens this on your phone" />
      <ol className="k-steps">
        <li>
          <b>Point your phone’s camera here</b>
          <small>and sign in as you</small>
        </li>
        <li>
          <b>Your face or finger makes the main key</b>
          <small>asked twice, so that it is sure to come back</small>
        </li>
        <li>
          <b>Say who your friends are, and hold to protect</b>
          <small>what you chose here comes along</small>
        </li>
      </ol>
      <p className="y-say k-wait">
        <i aria-hidden /> Waiting for your phone
      </p>
    </div>
  );
}

/** Where the form begins: what they chose on the Mac, or what the account had before it was brought back. */
export interface Begins {
  readonly dollarsADay: Dec;
  readonly friends: number;
  readonly people: readonly Someone[];
}
export const startFrom = (account: Account, { dollar }: Offer): Begins => ({
  dollarsADay: account.coins.find((one) => one.asset === dollar)?.aDay ?? '500',
  friends: account.guardians.length || 5,
  people: account.guardians,
});
/** The key, who brings you back, and the one press. `take`: the same after a claim, when all is set anew. */
export function Setting({
  offer,
  start,
  take,
  phone,
  done,
}: {
  offer: Offer;
  start: Begins;
  /**
   * Null: a new account. Else the one that becomes theirs. For an heir the wallet that is open here owns it from then on, so there is no main key to make
   * and no everyday wallet yet.
   */
  take: { readonly account: string; readonly as: 'new key' | 'heir' } | null;
  phone: boolean;
  /** It is there, or theirs again: now they see it. */ done(): void;
}): JSX.Element {
  const part = usePlug().protected,
    key = useKnown(part?.key) ?? null,
    draft = useKnown(part?.draft) ?? null,
    typed = take ? null : draft,
    heirOf = take?.as === 'heir',
    [people, setPeople] = useState(typed?.guardians ?? start.people),
    [dollarsADay, setDollars] = useState(typed?.aDay ?? start.dollarsADay),
    [heir, setHeir] = useState<readonly Someone[]>(typed?.heir ? [typed.heir] : []),
    many = people.length || start.friends,
    choice: Choice = { dollarsADay, friends: many, ...proposed(many) },
    /** The limit is said in dollars, so it stands on the coin that is one. Without one nothing is guessed. */
    dollar = offer.dollar;
  const typing = (next: { people?: readonly Someone[]; dollarsADay?: Dec; heir?: readonly Someone[] }): void => {
    const all = { people, dollarsADay, heir, ...next };
    setPeople(all.people);
    setDollars(all.dollarsADay);
    setHeir(all.heir);
    if (!take) part?.keep({ aDay: all.dollarsADay, guardians: all.people, heir: all.heir[0] ?? null });
  };
  if (!part) return <p className="y-say">It isn’t offered here.</p>;
  if (!key && !heirOf) return <KeyFirst />;
  const order: ProtectedOrder = {
    ...(take ? { do: 'take' as const, ...take } : { do: 'protect' as const }),
    everyday: heirOf ? null : (offer.everyday ?? ''),
    limits: dollar ? [{ asset: dollar, aDay: dollarsADay, perPayee: dollarsADay }] : [],
    guardians: people,
    need: choice.need,
    overrule: choice.overrule,
    heir: heir[0] ?? null,
    silence: heir[0] ? offer.waits.silence : 0,
  };
  return (
    <div className="k-set">
      {heirOf ? (
        <p className="y-lead">
          The wallet that is open here owns it from now on. Nothing from before counts any more, so say all of it again.
        </p>
      ) : key ? (
        <KeyLine of={key} both={offer.everydayHere} />
      ) : null}
      <div className="k-part">
        <h3>A day out of it</h3>
        <Chips<Dec>
          all={DAILY.includes(dollarsADay) ? DAILY : [dollarsADay, ...DAILY]}
          on={dollarsADay}
          set={(to) => typing({ dollarsADay: to })}
          say={(x) => cash(x, false, 0)}
          label="Dollars a day"
        />
      </div>
      <div className="k-part">
        <h3>
          Friends who bring you back <small>{people.length ? `${people.length} so far` : 'three or more'}</small>
        </h3>
        <Friends all={people} set={(to) => typing({ people: to })} />
        <p className="y-say">Two friends mustn’t be one person, and none of them you.</p>
      </div>
      <div className="k-part">
        <h3>
          Who gets it when you are gone <small>you can leave this open</small>
        </h3>
        <Friends all={heir} set={(to) => typing({ heir: to })} most={1} />
        {heir[0] ? (
          <p className="y-say">
            {heir[0].name ?? 'They'} can ask for it once your main key was silent for {long(offer.waits.silence)}, and get it{' '}
            {long(offer.waits.notice)} later. One press from you ends that.
          </p>
        ) : null}
      </div>
      {people.length >= 3 ? <Ends of={choice} waits={offer.waits} /> : null}
      {heirOf ? (
        offer.everydayHere ? null : (
          <p className="y-say">Open the wallet they named you with first.</p>
        )
      ) : offer.everyday ? null : (
        <p className="y-say">Open the wallet you pay with first. It becomes the everyday one.</p>
      )}
      {dollar ? null : <p className="y-say">This network has no dollar coin we know, so no limit can be set in dollars.</p>}
      <Order
        order={order}
        hold={take ? 'Hold to take it back' : 'Hold to protect'}
        phone={phone}
        done={done}
        off={people.length < 3 || (heirOf ? !offer.everydayHere : !offer.everyday) || !dollar}
      />
      <NotCovered />
    </div>
  );
}
export const KeyLine = ({ of, both }: { of: MainKey; both?: boolean }): JSX.Element => (
  <p className={`k-key${of.copied ? ' copied' : ''}`}>
    <Mark of={of.copied ? 'alarm' : 'finger'} />
    <span>
      <b>{of.copied ? 'Your main key is on this phone, and it travels' : 'Your main key is on this phone'}</b>
      <small>
        {of.copied
          ? 'Your Apple or Google account copies it to your other devices. Whoever gets into one of those, or into that account, has it too.'
          : 'It is on no other device. That is why your friends matter.'}
        {both ? ' Your everyday wallet is open on this phone too, so whoever unlocks it has both.' : ''}
      </small>
    </span>
  </p>
);
function KeyFirst(): JSX.Element {
  const part = usePlug().protected,
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  const work = async (go: Promise<MainKey | Refused>): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await go;
    setBusy(false);
    if ('refused' in out) say(out);
  };
  if (!part) return <p className="y-say">It isn’t offered here.</p>;
  return (
    <div className="k-set">
      <p className="y-lead">
        Your main key is made out of your face or finger on this phone. We never see it, and nobody can give it back to you but your
        friends.
      </p>
      {said ? <Heard of={said} /> : null}
      <Press off={busy} press={() => void work(part.makeKey())}>
        {busy ? 'Your phone asks you twice…' : 'Make my main key'}
      </Press>
      <Press quiet off={busy} press={() => void work(part.findKey())}>
        It is on this phone already
      </Press>
    </div>
  );
}
/** Who they are. An address is long, so a name stands before it. It is kept with the person's account, and nobody else sees it. */
export function Friends({
  all,
  set,
  most = 10,
}: {
  all: readonly Someone[];
  set(to: readonly Someone[]): void;
  most?: number;
}): JSX.Element {
  const [name, setName] = useState(''),
    [address, setAddress] = useState('');
  const add = (): void => {
    const to = address.trim();
    if (!to || all.some((one) => one.address.toLowerCase() === to.toLowerCase())) return;
    set([...all, { address: to, name: name.trim() || null }]);
    setName('');
    setAddress('');
  };
  return (
    <div className="y-rows k-friends">
      {all.map((one) => (
        <div className="y-row" key={one.address}>
          <Mark of="person" />
          <span className="name">
            {one.name ?? 'No name'}
            <small>{short(one.address)}</small>
          </span>
          <button
            type="button"
            className="k-off"
            aria-label={`Take ${one.name ?? one.address} off`}
            onClick={() => set(all.filter((x) => x !== one))}
          >
            <Mark of="cross" />
          </button>
        </div>
      ))}
      {all.length >= most ? null : (
        <form
          className="k-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            aria-label={most === 1 ? 'Your heir’s name' : 'Their name'}
            maxLength={40}
          />
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Their wallet, 0x…"
            aria-label={most === 1 ? 'The address of your heir’s wallet' : 'The address of their wallet'}
            autoCapitalize="none"
            spellCheck={false}
          />
          <Press quiet small press={add}>
            Add
          </Press>
          {/* Without one the phone's own Go key does nothing. */}
          <input type="submit" hidden />
        </form>
      )}
    </div>
  );
}
export const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
