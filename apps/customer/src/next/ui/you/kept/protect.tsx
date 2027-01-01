/** Setting it up. On the Mac somebody tries it out and takes it along to their phone. There the main key is made, and there it stays. */
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import type { Dec, Refused } from '../../../plug.ts';
import { BY_ITSELF, CANT_SEND, NAMED_FOR_LATER } from '../../../base/protected-said.ts';
import type { Account, Found, MainKey, Offer, ProtectedOrder, Someone } from '../../../plug/protected.ts';
import { Mark, Press } from '../bits.tsx';
import { squareCode } from '../qr.ts';
import { Ends } from './ends.tsx';
import { FindKey } from './main-key.tsx';
import { DAY, friendsWords, GOOD, long, ONE_MORE, proposed, type Choice } from './ends.ts';
import { Heard, Order } from './order.tsx';
import { Reaches } from './reach.tsx';
import { short } from './said.ts';

export const DAILY: readonly Dec[] = ['200', '500', '2000'],
  MANY: readonly number[] = [3, 4, 5, 7];
/** Said before anything is made. */
const FOUR = `Four are best, three the fewest. ${friendsWords(GOOD)}`;
export const first = (friends = GOOD, dollarsADay: Dec = '500'): Choice => ({ dollarsADay, friends, ...proposed(friends) });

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
export function Chips<T extends string | number>({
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
/** Before the first step of anything that begins: `offer.notYet`, as the engine says it. */
export const NotYet = ({ why }: { why: Refused }): JSX.Element => (
  <p className="y-wrong" role="status">
    {why.words}
  </p>
);
/** The same on the way back into an account that stands: it goes on, and this says with what. */
export const ByItself = ({ offer }: { offer: Offer | null }): JSX.Element | null =>
  offer?.notYet ? (
    <p className="y-say" role="status">
      {BY_ITSELF}
    </p>
  ) : null;
/** At an account that is there. */
export const CantSend = (): JSX.Element => (
  <p className="y-wrong" role="status">
    {CANT_SEND}
  </p>
);
/** What it doesn't cover stands beside what it does, always, and that the waits are short where they are. */
export const NotCovered = ({ waits, account = null }: { waits: Offer['waits'] | undefined; account?: Account | null }): JSX.Element => (
  <ul className="k-not">
    {waits && waits.slow < DAY ? (
      <li>
        <b>Shorter than for real:</b> every wait here is minutes. With real money it will be days.
      </li>
    ) : null}
    <li>
      <b>Warnings:</b> <Reaches account={account} />
    </li>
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
        <h1>A stolen everyday wallet gets {cash(choice.dollarsADay, false, 0)} a day, not everything</h1>
        <p>
          Your money moves to an address of its own. Your everyday wallet pays out of it, up to your limit. The main key stays on your
          phone, and your friends bring you back. {friendsWords(choice.friends)} {choice.friends < GOOD ? ONE_MORE : ''}
        </p>
      </div>
      <div className="k-choose">
        <label>
          <small>Daily limit</small>
          <Chips
            all={DAILY}
            on={choice.dollarsADay ?? ''}
            set={(dollarsADay) => set({ ...choice, dollarsADay })}
            say={(x) => cash(x, false, 0)}
            label="Daily limit"
          />
        </label>
        <label>
          <small>Friends, four or more are best</small>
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
      <NotCovered waits={offer.waits} />
    </div>
  );
}
/** Theirs stands already, and this browser doesn't know its key: after a sign-out, or when its page was closed before it said so. */
const There = ({ small }: { small?: boolean }): JSX.Element => (
  <>
    <p className="y-say">Have a protected account already? Its main key opens it here.</p>
    <FindKey account={null} {...(small ? { small } : {})} />
  </>
);
/** The Mac's right side: it goes on on the phone. */
export function OnPhone({ link, offer }: { link: string; offer: Offer | null }): JSX.Element {
  if (offer?.notYet)
    return (
      <div className="k-set">
        <NotYet why={offer.notYet} />
        <There />
      </div>
    );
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
          <b>Create the main key with your face or finger</b>
          <small>asked twice, so that it is sure to come back</small>
        </li>
        <li>
          <b>Name your friends, and hold to protect</b>
          <small>four are best, three the fewest, by @name or wallet address. What you chose here comes along</small>
        </li>
      </ol>
      <p className="y-say k-wait">
        <i aria-hidden /> Waiting for your phone
      </p>
      <There />
    </div>
  );
}

/** Where the form begins: what they chose on the Mac, or what the account had before it was brought back. */
export interface Begins {
  readonly dollarsADay: Dec;
  readonly friends: number;
  readonly people: readonly Someone[];
  /** Who was to get it. Never filled in: whoever had the key could have named them. Only said, so that nobody misses them later. */
  readonly heir?: Someone | null;
  /** It had no everyday wallet any more, as after a theft. The way back never names one by itself: it could be the stolen one. */
  readonly noEveryday?: boolean;
}
export const startFrom = (account: Account, { dollar }: Offer): Begins => ({
  dollarsADay: account.coins.find((one) => one.asset === dollar)?.aDay ?? '500',
  friends: account.guardians.length || GOOD,
  people: account.guardians,
  heir: account.heir?.who ?? null,
  noEveryday: account.everyday === null,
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
    /** After a recovery only on purpose: the phone they lost still holds that wallet. */ [isPaying, letPay] = useState(false),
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
  if (offer.notYet && (!take || heirOf))
    return (
      <div className="k-set">
        <NotYet why={offer.notYet} />
        {heirOf ? null : <There />}
        <NotCovered waits={offer.waits} />
      </div>
    );
  if (!key && !heirOf) return <KeyFirst />;
  // One that can't send is never named, or it would stand there and pay nothing.
  const named = heirOf || offer.notYet || start.noEveryday ? null : offer.everyday,
    everyday = take ? (isPaying ? named : null) : offer.notYet ? null : (offer.everyday ?? '');
  const order: ProtectedOrder = {
    ...(take ? { do: 'take' as const, ...take } : { do: 'protect' as const }),
    everyday,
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
        <KeyLine of={key} both={everyday !== null && offer.everydayHere} />
      ) : null}
      <div className="k-part">
        <h3>Daily limit</h3>
        <Chips<Dec>
          all={DAILY.includes(dollarsADay) ? DAILY : [dollarsADay, ...DAILY]}
          on={dollarsADay}
          set={(to) => typing({ dollarsADay: to })}
          say={(x) => cash(x, false, 0)}
          label="Daily limit"
        />
      </div>
      <div className="k-part">
        <h3>
          Friends{' '}
          <small>
            {people.length < 3 ? `${people.length} named, at least 3` : `${choice.need} of ${people.length} if you lose your key`}
          </small>
        </h3>
        <p className="y-say">
          {people.length < 3 ? FOUR : friendsWords(people.length)} {people.length === 3 ? ONE_MORE : ''}
        </p>
        <Friends all={people} set={(to) => typing({ people: to })} />
        <p className="y-say">Two friends mustn’t be one person, and none of them you.</p>
      </div>
      <div className="k-part">
        <h3>
          Heir <small>optional, gets it when you are gone</small>
        </h3>
        <Friends all={heir} set={(to) => typing({ heir: to })} most={1} />
        {heir[0] && offer.heirLater ? (
          <p className="y-say">You can name them now. {NAMED_FOR_LATER}.</p>
        ) : heir[0] ? (
          <p className="y-say">
            {heir[0].name ?? 'They'} can ask for it once your main key was silent for {long(offer.waits.silence)}, and get it{' '}
            {long(offer.waits.notice)} later. One press from you ends that.
          </p>
        ) : take && start.heir ? (
          <p className="y-say">
            It was {start.heir.name ? `${start.heir.name}, ` : ''}
            {short(start.heir.address)}. Name them again if it still is.
          </p>
        ) : null}
      </div>
      {take && named ? (
        <div className="k-part">
          <h3>
            Everyday wallet <small>optional, off until you name it</small>
          </h3>
          <label className="k-check">
            <input type="checkbox" checked={isPaying} onChange={(e) => letPay(e.target.checked)} />
            <span>
              Let {short(named)} withdraw up to {cash(dollarsADay, false, 0)} a day
            </span>
          </label>
          <p className="y-say">{STILL_SIGNS(cash(dollarsADay, false, 0))}</p>
          <Elsewhere />
        </div>
      ) : null}
      {people.length >= 3 ? <Ends of={{ ...choice, everyday: everyday !== null }} waits={offer.waits} /> : null}
      {heirOf ? (
        offer.everydayHere ? null : (
          <p className="y-say">Open the wallet they named you with first.</p>
        )
      ) : offer.notYet ? (
        <>
          <ByItself offer={offer} />
          <p className="y-say">No everyday wallet is named now. You name it here once it can send.</p>
        </>
      ) : start.noEveryday ? (
        <p className="y-say">
          No everyday wallet was left, so none is named now. You can name one here afterwards, and never one that was stolen.
        </p>
      ) : offer.everyday || take ? null : (
        <p className="y-say">Open the wallet you pay with first. It becomes the everyday one.</p>
      )}
      {dollar ? null : <p className="y-say">This network has no dollar coin we know, so no limit can be set in dollars.</p>}
      <NotCovered waits={offer.waits} />
      <Order
        order={order}
        hold={take ? 'Hold to take it back' : 'Hold to protect'}
        phone={phone}
        done={done}
        off={people.length < 3 || (heirOf ? !offer.everydayHere : everyday === '') || !dollar}
      />
      {/* Whoever made a second key by mistake: the first one has the account. */}
      {take ? null : <There small />}
    </div>
  );
}
/** Signing a phone out ends what it does here. The wallet on it asks nobody of us before it signs, so nothing else is promised. */
const STILL_SIGNS = (aDay: string): string =>
  `Whoever holds your lost phone and unlocks it could then take up to ${aDay} a day. Signing it out isn’t enough: the wallet on it still signs.`;
/** Every other device of theirs, in one press and on this page: nothing that they filled in is lost. */
function Elsewhere(): JSX.Element | null {
  const { person } = usePlug(),
    others = useKnown(person?.devices)?.list.filter((one) => one.signedIn && !one.here) ?? [],
    [said, say] = useState<string | null>(null);
  if (said) return <p role="status">{said}</p>;
  if (!person || !others.length) return null;
  return (
    <Press
      quiet
      small
      press={() => {
        say('Signing out…');
        void person.do({ do: 'sign out the others' }).then(
          (out) => say('words' in out ? out.words : 'Not signed out. Open your account to try again.'),
          () => say('No answer yet. Your account shows who is signed in.'),
        );
      }}
    >
      {others.length === 1 ? `Sign out ${others[0]!.name}` : `Sign out your ${others.length} other devices`}
    </Press>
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
  if (!part) return <p className="y-say">It isn’t offered here.</p>;
  const make = async (): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await part.makeKey();
    setBusy(false);
    if ('refused' in out) say(out);
  };
  return (
    <div className="k-set">
      <p className="y-lead">
        Your main key is made with your face or finger on this phone. We never see it, and nobody can bring you back but your friends.
      </p>
      <p className="y-say">
        <b>Have four friends ready</b>, by @name or wallet address. {FOUR}
      </p>
      {said ? <Heard of={said} /> : null}
      <Press off={busy} press={() => void make()}>
        {busy ? 'Your phone asks you twice…' : 'Create main key'}
      </Press>
      <There />
    </div>
  );
}
/**
 * Who they are: found by the @name everybody pays them by, or by an address typed by hand. The address stands beside the name, because the account goes by
 * it. A name of one's own for an address is kept with the person's account, and nobody else sees it.
 */
export function Friends({
  all,
  set,
  most = 10,
  who = most === 1 ? 'Your heir' : 'A friend',
}: {
  all: readonly Someone[];
  set(to: readonly Someone[]): void;
  most?: number;
  /** What a screen reader calls them. */ who?: string;
}): JSX.Element {
  const plug = usePlug(),
    part = plug.protected,
    byName = useKnown(part?.offer)?.byName === true,
    isByHand = (text: string): boolean => !byName || /^0x/i.test(text.trim()),
    known = useKnown(byName ? plug.pay?.people : undefined) ?? [],
    [typed, setTyped] = useState(''),
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null),
    /** With what they called them when they asked. */
    [odd, ask] = useState<{ found: Found; called: string } | null>(null),
    list = useRef(all),
    byHand = isByHand(typed),
    bare = typed.trim().replace(/^@/, '').toLowerCase(),
    near =
      byHand || !bare
        ? []
        : known
            .filter(
              ({ handle, noWallet }) => !noWallet && handle.toLowerCase().startsWith(bare) && !all.some((one) => one.name === `@${handle}`),
            )
            .slice(0, 3);
  useEffect(() => void (list.current = all));
  const type = (text: string): void => {
    setTyped(text);
    // What nobody sees any more names nobody.
    if (!isByHand(text)) setName('');
    say(null);
    ask(null);
  };
  const put = ({ who }: Found, called: string): void => {
    // Whatever was taken off or added while the name was looked up stays so.
    const now = list.current;
    if (now.some((one) => one.address.toLowerCase() === who.address.toLowerCase()))
      return say({ refused: 'next.twice', words: `${who.name ?? short(who.address)} stands here already.` });
    if (now.length >= most) return;
    set([...now, { address: who.address, name: called || who.name }]);
    type('');
    setName('');
  };
  const add = async (text = typed): Promise<void> => {
    if (!part || busy || !text.trim()) return;
    // Their own word for somebody belongs to the address it stands beside, and to nothing that is looked up.
    const called = isByHand(text) ? name.trim() : '';
    setBusy(true);
    say(null);
    const out = await part.find(text);
    setBusy(false);
    if ('refused' in out) say(out);
    else if (out.odd) ask({ found: out, called });
    else put(out, called);
  };
  return (
    <div className="y-rows k-friends">
      {all.map((one) => (
        <div className="y-row" key={one.address}>
          <Mark of="person" />
          <span className="name">
            {one.name ?? 'No name'}
            <small title={one.address}>{short(one.address)}</small>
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
        <>
          <form
            className="k-add"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <input
              value={typed}
              onChange={(e) => type(e.target.value)}
              placeholder={byName ? '@name, or 0x…' : 'Their wallet, 0x…'}
              aria-label={`${who}: ${byName ? 'their @name or ' : ''}the address of their wallet`}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
            />
            {byHand ? (
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="What you call them"
                aria-label={who === 'Your heir' ? 'What you call your heir' : 'What you call them'}
                maxLength={40}
              />
            ) : null}
            <Press quiet small off={busy} press={() => void add()}>
              {busy ? 'Looking…' : 'Add'}
            </Press>
            {/* Without one the phone's own Go key does nothing. */}
            <input type="submit" hidden />
          </form>
          {near.length ? (
            <div className="k-near">
              {near.map(({ handle }) => (
                <Press key={handle} quiet small off={busy} press={() => void add(`@${handle}`)}>
                  @{handle}
                </Press>
              ))}
            </div>
          ) : null}
          {said ? <Heard of={said} /> : null}
          {odd ? (
            <>
              <p className="y-wrong" role="alert">
                {odd.found.odd} Their wallet is {short(odd.found.who.address)}.
              </p>
              <Press quiet small press={() => put(odd.found, odd.called)}>
                Add {odd.found.who.name}
              </Press>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
