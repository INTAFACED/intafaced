/** Setting it up. On the Mac somebody tries it out and takes it along to their phone. There the main key is made, and there it stays. */
import { useMemo, useState, type JSX } from 'react';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Dec, Refused } from '../../../plug.ts';
import type { MainKey, Offer, ProtectedOrder, ProtectedOutcome, ProtectedReviewed, Someone } from '../../../plug/protected.ts';
import { Hold } from '../../glass/hold.tsx';
import { Mark, Press } from '../bits.tsx';
import { squareCode } from '../qr.ts';
import { Ends } from './ends.tsx';
import { proposed, type Choice } from './ends.ts';

const DAILY: readonly Dec[] = ['200', '500', '2000'],
  MANY = [3, 4, 5, 7] as const;
export const first = (friends = 5, perDay: Dec = '500'): Choice => ({ perDay, friends, ...proposed(friends) });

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
        <h1>A stolen everyday key gets {cash(choice.perDay, false, 0)} a day, not everything</h1>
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
            on={choice.perDay ?? ''}
            set={(perDay) => set({ ...choice, perDay })}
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

/** The phone: the key, who brings you back, and the one press. */
export function Setting({ offer, start }: { offer: Offer; start: Choice }): JSX.Element {
  const part = usePlug().protected,
    key = useKnown(part?.key) ?? null,
    [people, setPeople] = useState<readonly Someone[]>([]),
    [perDay, setPerDay] = useState(start.perDay ?? '500'),
    [review, setReview] = useState<ProtectedReviewed | null>(null),
    [said, say] = useState<Refused | ProtectedOutcome | null>(null),
    [busy, setBusy] = useState(false);
  const choice: Choice = { perDay, friends: people.length || start.friends, ...proposed(people.length || start.friends) };
  const work = async <T,>(go: Promise<T | Refused>, then: (out: T) => void): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await go;
    setBusy(false);
    if (typeof out === 'object' && out !== null && 'refused' in out) say(out);
    else then(out);
  };
  if (!part) return <p className="y-say">It isn’t offered here.</p>;
  if (!key)
    return (
      <KeyFirst
        busy={busy}
        make={() => void work<MainKey>(part.makeKey(), () => undefined)}
        find={() => void work<MainKey>(part.findKey(), () => undefined)}
        said={said}
      />
    );
  const order: ProtectedOrder = {
    do: 'protect',
    everyday: offer.everyday ?? '',
    limits: offer.assets.slice(0, 1).map((asset) => ({ asset, perDay, perPayee: perDay })),
    guardians: people,
    need: choice.need,
    overrule: choice.overrule,
    heir: null,
    silence: 0,
  };
  return (
    <div className="k-set">
      <KeyLine of={key} both={offer.everydayHere} />
      <div className="k-part">
        <h3>A day out of it</h3>
        <Chips
          all={DAILY}
          on={perDay}
          set={(to) => (setPerDay(to), setReview(null))}
          say={(x) => cash(x, false, 0)}
          label="Dollars a day"
        />
      </div>
      <div className="k-part">
        <h3>
          Friends who bring you back <small>{people.length ? `${people.length} so far` : 'three or more'}</small>
        </h3>
        <Friends all={people} set={(to) => (setPeople(to), setReview(null))} />
      </div>
      {people.length >= 3 ? <Ends of={choice} waits={offer.waits} /> : null}
      {review?.means ? <p className="k-means">{review.means}</p> : null}
      {said ? <Heard of={said} /> : null}
      {offer.everyday ? null : <p className="y-say">Open the wallet you pay with first. It becomes the everyday one.</p>}
      {review ? (
        <Hold off={busy} thumb go={() => void part.send(review).then(say)}>
          Hold to protect
        </Hold>
      ) : (
        <Press off={busy || people.length < 3 || !offer.everyday} press={() => void work<ProtectedReviewed>(part.review(order), setReview)}>
          Look at it once more
        </Press>
      )}
      <NotCovered />
    </div>
  );
}
export const Heard = ({ of }: { of: Refused | ProtectedOutcome }): JSX.Element => (
  <p className={'result' in of && of.result === 'done' ? 'y-done' : 'y-wrong'} role="alert">
    {of.words}
  </p>
);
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
function KeyFirst({
  busy,
  make,
  find,
  said,
}: {
  busy: boolean;
  make(): void;
  find(): void;
  said: Refused | ProtectedOutcome | null;
}): JSX.Element {
  return (
    <div className="k-set">
      <p className="y-lead">
        Your main key is made out of your face or finger on this phone. We never see it, and nobody can give it back to you but your
        friends.
      </p>
      {said ? <Heard of={said} /> : null}
      <Press off={busy} press={make}>
        {busy ? 'Your phone asks you twice…' : 'Make my main key'}
      </Press>
      <Press quiet off={busy} press={find}>
        It is on this phone already
      </Press>
    </div>
  );
}
/** Who they are. An address is long, so a name stands before it, and only this device knows the name. */
function Friends({ all, set }: { all: readonly Someone[]; set(to: readonly Someone[]): void }): JSX.Element {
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
      <form
        className="k-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="Their name" maxLength={40} />
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Their wallet, 0x…"
          aria-label="The address of their wallet"
          autoCapitalize="none"
          spellCheck={false}
        />
        <Press quiet small press={add}>
          Add
        </Press>
      </form>
      <p className="y-say">Two friends mustn’t be one person, and none of them you.</p>
    </div>
  );
}
export const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
