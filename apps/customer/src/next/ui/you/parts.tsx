/** The pieces of the account room, the same on the Mac and on the phone: how safe, how far a stranger gets, the ways in, who is in, and the way out of trouble. */
import { PUBLIC_ACCOUNT } from '../../base/first-words.ts';
import { useContext, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Plug } from '../../plug.ts';
import type { CopyPart } from '../../plug/copy.ts';
import type { Device, Devices, Gain, Key, Reach, Telling as Told, Trader, WayIn } from '../../plug/person.ts';
import { around } from '../../base/around.ts';
import { age } from '../../base/format.ts';
import { firstLook, pageNow } from '../../base/first-look.ts';
import { pagesNextDoor } from '../../base/next-door.ts';
import { NOT_YET } from '../../base/known.ts';
import { forSupport, lockWay, lockWords } from '../../base/sign-in-lock.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { day, hour, HouseIs, useKnown, usePlug, when } from '../columns/kit.tsx';
import { Why, useWhy } from '../columns/state.tsx';
import type { Act } from '../columns/trail.ts';
import { TONES, useLook } from '../glass/tone.ts';
import { turn } from '../glass/tuner-state.ts';
import { Mark, Press, type MarkOf } from './bits.tsx';
import { KeptTrouble } from './kept/index.tsx';
import { choose } from '../../speech/chosen.ts';
import { NAMES, appLanguage, nextLanguage } from '../../speech/app/pick.tsx';
import { useHidden } from './eye.tsx';
import { midway, nameOf, safeOf, secondOf, stepOf } from './words.ts';

export type Go = (act: Act) => void;
const ago = (at: number, now: number): string => (at && now - at > 59_000 ? `${age(at, now)} ago` : 'just now');

// ---------------------------------------------------------------- nobody is in

/** Nobody is signed in on this device: they never were, or another device of theirs signed it out. Then there is no account to show, and nothing to press but this. */
export function useOutside(): { outside: boolean; /** It ended while this page stood here. */ left: boolean } {
  const as = useKnown(usePlug().who)?.as,
    was = useRef(false);
  if (as === 'person') was.current = true;
  return { outside: as === 'visitor', left: as === 'visitor' && was.current };
}
export function Outside(): JSX.Element {
  const { leave } = useContext(HouseIs);
  return (
    <div className="y-safe">
      <h1>Nobody is signed in here</h1>
      <p>Sign in to check your account’s security, signed-in devices and recent activity.</p>
      {leave ? <Press press={() => leave({ room: 'door', part: 'account' })}>Sign in</Press> : null}
    </div>
  );
}

// ---------------------------------------------------------------- how safe

export function Safe({ go, children }: { go: Go; /** Under what is said of the account itself. */ children?: ReactNode }): JSX.Element {
  const p = usePlug().person,
    s = useKnown(p?.security),
    st = useKnown(p?.standing),
    d = useKnown(p?.devices),
    me = useKnown(p?.me),
    now = useNow(30_000),
    why = useWhy('How safe your account is', p?.security, p?.standing);
  if (!s || !st)
    return (
      <div className="y-safe">
        <p className="y-say">{why}</p>
      </div>
    );
  const it = safeOf(s, st, d, me?.email ?? null),
    dev = it.device,
    waits = d?.waiting.find((w) => w.until > now);
  if (waits && it.is !== 'now')
    return (
      <div className="y-safe now">
        <h1>{waits.name} wants to sign in</h1>
        <p>Approve only if you have the device and started this sign-in. Otherwise, leave it unapproved.</p>
        <Press press={() => go({ do: 'let in', id: waits.id })}>Approve sign-in</Press>
      </div>
    );
  return (
    <div className={`y-safe ${it.is}`}>
      <h1>{it.title}</h1>
      <p>{dev ? `${dev.name}${dev.country ? `, ${dev.country}` : ''}, ${ago(dev.used, now)}.` : it.words}</p>
      {dev ? (
        <span className="y-two">
          <Press press={() => go({ do: 'forget device', id: dev.id })}>Reject and sign it out</Press>
          <Press quiet press={() => go({ do: 'that was me', id: dev.id })}>
            That was me
          </Press>
        </span>
      ) : it.act ? (
        <Press quiet={it.is === 'shut'} press={() => go(it.act!.to)}>
          {it.act.words}
        </Press>
      ) : null}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- how far a stranger gets

const STOPS: readonly (readonly [Gain, string, string])[] = [
    ['see', 'Can see everything', 'can see everything'],
    ['change sign-in', 'Can change sign-in', 'can change how you sign in'],
    ['trade', 'Can trade', 'can trade'],
  ],
  OF: Partial<Record<Reach['of'], MarkOf>> = { mail: 'mail', password: 'word', device: 'laptop' };
const holds = (r: Reach, got: number): string =>
  r.stops
    ? got
      ? `${r.stops} blocks the rest`
      : `${r.stops} blocks it`
    : r.of === 'mail'
      ? 'The emailed code is enough'
      : r.of === 'password'
        ? 'It is enough by itself'
        : 'Nothing else is asked';
/** One line for each thing somebody could lay hands on: it runs as far as that thing opens the account, and stands still at what holds. */
export function Stranger(): JSX.Element | null {
  const p = usePlug().person,
    all = useKnown(p?.reach);
  if (!all?.length) return null;
  return (
    <div className="y-far">
      <header>
        <span>
          <h2>If someone else has</h2>
          <span className="y-key" aria-hidden>
            <i className="got" /> Yes <i /> No <i className="held" /> Blocked here
          </span>
        </span>
        {STOPS.map(([k, w]) => (
          <small key={k}>{w.replace('-', '\u2011').replace('everything', 'every\u00ADthing')}</small>
        ))}
      </header>
      {all.map((r) => {
        const far = STOPS.findLastIndex(([k]) => r.gets.includes(k)),
          can = STOPS.filter(([k]) => r.gets.includes(k)).map(([, , w]) => w);
        return (
          <div
            key={r.id}
            className={`y-run${can.length ? '' : ' shut'}`}
            role="img"
            aria-label={`${r.words}: ${can.length ? `a stranger ${can.join(' and ')}` : 'opens nothing'}.${r.stops ? ` ${r.stops} stops them.` : ''}`}
          >
            <span className="name">
              <Mark of={OF[r.of] ?? 'lock'} />
              <span>
                {r.words}
                <small>{holds(r, can.length)}</small>
              </span>
            </span>
            <span className="y-way">
              {far < 0 ? <i className="gate first" /> : null}
              {STOPS.map(([k], i) => (
                <i
                  key={k}
                  className={`${i <= far ? 'ran' : 'rest'} ${r.gets.includes(k) ? 'got' : far < 0 ? 'dry' : i < far ? 'held hop' : 'held'}`}
                >
                  {i < far && !r.gets.includes(k) ? <b /> : null}
                </i>
              ))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- the ways in

const FACE: Readonly<Record<WayIn['kind'], MarkOf>> = {
  password: 'word',
  'mailed code': 'mail',
  'texted code': 'phone',
  passkey: 'finger',
  authenticator: 'digits',
  wallet: 'wallet',
};
/** One line. With `press` the whole of it is pressed, and `end` says what for. */
export function Row({
  face,
  name,
  more,
  end,
  press,
  className = '',
}: {
  face: MarkOf;
  name: ReactNode;
  more?: ReactNode;
  end?: ReactNode;
  press?: () => void;
  className?: string;
}): JSX.Element {
  const inside = (
    <>
      <Mark of={face} />
      <span className="name">
        {name}
        {more ? <small>{more}</small> : null}
      </span>
      {end !== undefined ? (
        <span className="end" data-verb={press ? true : undefined}>
          {end}
        </span>
      ) : null}
    </>
  );
  return press ? (
    <button type="button" className={`y-row ${className}`} onClick={press}>
      {inside}
    </button>
  ) : (
    <div className={`y-row ${className}`}>{inside}</div>
  );
}
/** Whether sign-in changes are locked, by whom, and the one way out. `asking`: it stands in the form that asks for the unlock, which offers no second one. */
export function LockLine({ go, asking = false }: { go: Go; asking?: boolean }): JSX.Element | null {
  const p = usePlug().person,
    s = useKnown(p?.security),
    st = useKnown(p?.standing),
    lock = s?.lock;
  if (!s || !lock || lock.is === 'open' || lock.is === 'loading') return null;
  const way = lockWay(
      lock,
      s.ways.some((w) => w.for.includes('second step')),
      st ? st.is === 'frozen' : null,
    ),
    press = (end: string, to: Act) => ({ end, press: () => go(to) });
  return (
    <Row
      face="lock"
      className="two"
      name={way ? 'Sign-in changes are locked' : 'Sign-in changes'}
      more={way ? lockWords(way, lock.is === 'locked' ? lock.until : null) : 'Whether they are locked can’t be read right now.'}
      {...(way === 'unlock' && !asking && p?.can('ask to unlock')
        ? press('Unlock', { do: 'ask to unlock' })
        : p?.letters && (forSupport(way) || (asking && way === 'unlock'))
          ? press('Write to us', { do: 'letters' })
          : {})}
    />
  );
}
export function Ways({ go }: { go: Go }): JSX.Element {
  const p = usePlug().person,
    s = useKnown(p?.security),
    mail = useKnown(p?.me)?.email;
  if (!s) return <Why what="Sign-in methods" of={[p?.security]} />;
  const has = (kind: WayIn['kind']): boolean => s.ways.some((w) => w.kind === kind),
    keys = has('passkey'),
    second = secondOf(s);
  const wordsOf = (w: WayIn): string => {
    if (second && (w.kind === 'password' || w.kind === 'mailed code')) return `the first step, then your ${second}`;
    if (w.kind === 'password') return 'signs you in';
    if (w.kind === 'mailed code')
      return s.ways.some((one) => one.kind === 'password') ? 'signs you in, without the password' : 'signs you in';
    if (w.kind === 'wallet') return 'signs you in';
    if (w.kind === 'authenticator')
      return s.recoveryCodesLeft === null
        ? 'asked for at every sign-in'
        : `asked for at every sign-in, ${s.recoveryCodesLeft} recovery codes left`;
    return `${s.asksForPasskey ? 'asked for at every sign-in' : 'one more way in'}${w.added ? `, since ${day(w.added)}` : ''}`;
  };
  return (
    <div className="y-rows">
      <LockLine go={go} />
      {mail && !mail.proved ? (
        <Row face="mail" name={mail.shown} more="not confirmed yet" end="Confirm" press={() => go({ do: 'prove email' })} />
      ) : null}
      {s.ways.map((w) => (
        <Row
          key={w.id}
          face={FACE[w.kind]}
          name={w.kind === 'mailed code' ? `Code to ${w.words}` : w.words}
          more={wordsOf(w)}
          {...(w.kind === 'password'
            ? { end: 'Change', press: () => go({ do: 'change password' }) }
            : w.kind === 'passkey' || w.kind === 'authenticator'
              ? { end: 'Open', press: () => go({ do: 'way', id: w.id }) }
              : {})}
        />
      ))}
      <Row
        face="plus"
        className="add"
        name={keys ? 'Add another passkey' : 'Add a passkey'}
        more="this device’s fingerprint, face or code"
        press={() => go({ do: 'add passkey' })}
      />
      {has('authenticator') ? null : (
        <Row
          face="plus"
          className="add"
          name="Add an authenticator"
          more="6 digits from an app on your phone"
          press={() => go({ do: 'add authenticator' })}
        />
      )}
      {keys ? (
        <Row
          face="lock"
          name="Ask for my passkey at every sign-in"
          end={<Switch on={s.asksForPasskey} />}
          press={() => go({ do: 'ask for my passkey' })}
        />
      ) : null}
      <Row
        face="clock"
        name="Automatic sign-out"
        end={s.idle.seconds ? `after ${spanOf(s.idle.seconds)}` : 'never'}
        press={() => go({ do: 'set idle sign-out' })}
      />
    </div>
  );
}
export const Switch = ({ on }: { on: boolean }): JSX.Element => (
  <i className={`y-switch${on ? ' on' : ''}`} role="img" aria-label={on ? 'on' : 'off'} />
);
const spanOf = (s: number): string => {
  const say = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
  return s < 5400
    ? say(Math.round(s / 60), 'minute')
    : s < 172_800
      ? say(Math.round(s / 3600), 'hour')
      : say(Math.round(s / 86_400), 'day');
};
/** One passkey, or the authenticator: what it is for, and what can be done with it. */
export function Way({ id, go, back }: { id: string; go: Go; back(): void }): JSX.Element {
  const p = usePlug().person,
    s = useKnown(p?.security),
    w = s?.ways.find((x) => x.id === id);
  if (!s) return <Why what="Sign-in methods" of={[p?.security]} />;
  if (!w)
    return (
      <div className="y-form">
        <p className="y-say">Removed from your account.</p>
        <Press press={back}>Good</Press>
      </div>
    );
  const app = w.kind === 'authenticator';
  return (
    <div className="y-form">
      <p className="y-lead">
        <b>{w.words}</b>
        {w.added ? ` since ${day(w.added)}.` : '.'}{' '}
        {app
          ? `Every sign-in asks for its 6 digits. ${s.recoveryCodesLeft ?? 0} recovery codes left, in case you lose your phone.`
          : s.asksForPasskey
            ? 'Every sign-in requires a passkey.'
            : 'It signs you in but isn’t required: your email or password still opens the account without it.'}
      </p>
      <Press quiet press={() => go(app ? { do: 'replace authenticator' } : { do: 'rename passkey', id })}>
        {app ? 'Move to another phone' : 'Rename'}
      </Press>
      {app ? (
        <Press quiet press={() => go({ do: 'new recovery codes' })}>
          Create new recovery codes
        </Press>
      ) : null}
      <Press quiet press={() => go({ do: 'remove way in', id })}>
        Remove
      </Press>
    </div>
  );
}

// ---------------------------------------------------------------- who may act for them

const useKeys = (): { list: readonly Key[] | null } => {
  const k = useKnown(usePlug().person?.keys);
  return { list: k ? k.list.filter((x) => !x.over) : null };
};
/** Its name, what it does, and the same in few words. A device is called what "Signed in now" calls it, so that both lines are read as the same one. */
function traderOf(t: Trader, devices: Devices | null): readonly [name: string, does: string, short: string] {
  if (t.id === 'stops')
    return ['Stop losses and take profits', 'INTAFACED sets them on each part of an order that fills in parts', 'INTAFACED sets them'];
  if (t.id === 'app')
    return t.here
      ? ['This device', 'sends the orders you confirm', 'sends your orders']
      : ['This device', 'still authorized, but this browser lost its key', 'lost its key'];
  if (t.program !== undefined) return [t.program, 'not ours. You authorized it to trade at the exchange', 'not ours'];
  const name = devices?.list.find((d) => d.id === t.device)?.name;
  return t.signedIn === false
    ? [
        name ?? 'A device you signed out',
        'signed out, so we accept no orders from it. Still authorized at the exchange',
        'no orders accepted',
      ]
    : [name ?? 'Another device', 'another device, sends the orders you confirm there', 'the other one'];
}
/** How many there are, for the line that leads here. Null: something isn't read yet, and then no number is said. */
const useActing = (): number | null => {
  const traders = useKnown(usePlug().person?.traders),
    { list } = useKeys();
  return traders && list ? traders.length + list.length : null;
};
/** The same as `Keys` with a line for each, for its card on the Mac. */
export function Acting({ go }: { go: Go }): JSX.Element {
  const p = usePlug().person,
    traders = useKnown(p?.traders),
    devices = useKnown(p?.devices) ?? null,
    { list } = useKeys();
  if (!traders || !list) return <Why what="Who may act for you" of={[p?.traders, p?.keys]} />;
  if (!traders.length && !list.length)
    return <p className="y-say">Nobody. Each device asks your wallet before its first order, and no program has a key.</p>;
  return (
    <div className="y-rows">
      {traders.map((t) => {
        const [name, , short] = traderOf(t, devices);
        return (
          <Row
            key={t.id}
            face={t.id === 'stops' ? 'lock' : 'laptop'}
            name={name}
            more={`${short}${t.ends ? `, until ${day(t.ends)}` : ''}`}
            end="End it"
            press={() => go({ do: 'stop trading for me', id: t.id })}
          />
        );
      })}
      {list.map((k) => (
        <Row key={k.id} face="key" name={k.name} more={k.allows.join(', ')} end="End it" press={() => go({ do: 'end key', id: k.id })} />
      ))}
    </div>
  );
}
/** The way to the room of their assistant. It alone connects one, ends one and says what it does, so no second place can say something else. */
function YourAI({ now }: { now: number }): JSX.Element | null {
  const { person, more } = usePlug(),
    { leave } = useContext(HouseIs),
    assistant = useKnown(person?.keys)?.assistant,
    all = useLive(assistant?.now ?? NOT_YET),
    rooms = useKnown(more?.rooms),
    on = all.is === 'known' ? all.value.jobs.filter((one) => one.state === 'open' && Date.parse(one.until) > now).length : null;
  if (!assistant || !leave || !rooms?.some((one) => one.name === 'ai') || (all.is === 'known' && !all.value.enabled)) return null;
  return (
    <div className="y-rows y-told">
      <Row
        className="two"
        face="laptop"
        name="Your AI"
        more={
          on === null
            ? all.is === 'loading'
              ? 'Loading connections…'
              : 'Connections unavailable'
            : on
              ? `${on} connected. You approve strategies and payments.`
              : 'No connections. Your AI can draft strategies and payments for your approval.'
        }
        end="Open"
        press={() => leave({ room: 'more', part: 'ai' })}
      />
    </div>
  );
}
/** Whatever acts without asking them each time: what their wallet allowed, and every program with a key that works. And the end of each. */
export function Keys({ go }: { go: Go }): JSX.Element {
  const p = usePlug().person,
    traders = useKnown(p?.traders),
    devices = useKnown(p?.devices) ?? null,
    { list } = useKeys(),
    now = useNow(30_000);
  return (
    <div className="y-form">
      <YourAI now={now} />
      <p className="y-lead">These can act without asking you each time. None can withdraw. End any you don’t recognize.</p>
      {traders ? (
        <div className="y-rows y-told">
          {traders.map((t) => {
            const [name, does] = traderOf(t, devices);
            return (
              <Row
                key={t.id}
                className="two"
                face={t.id === 'stops' ? 'lock' : 'laptop'}
                name={name}
                more={`${does}${t.ends ? `, until ${day(t.ends)}, ${hour(t.ends)}` : ''}`}
                end="End it"
                press={() => go({ do: 'stop trading for me', id: t.id })}
              />
            );
          })}
        </div>
      ) : (
        <Why what="What your wallet allowed" of={[p?.traders]} />
      )}
      {list ? (
        <div className="y-rows y-told">
          {list.map((k) => (
            <Row
              key={k.id}
              className="two"
              face="key"
              name={k.name}
              more={`${k.allows.join(', ')}, ${k.used ? `used ${ago(k.used, now)}` : `never used, made ${day(k.made)}`}${k.ends ? `, until ${day(k.ends)}` : ''}`}
              end="End it"
              press={() => go({ do: 'end key', id: k.id })}
            />
          ))}
        </div>
      ) : (
        <Why what="Your keys" of={[p?.keys]} />
      )}
      {traders && !traders.some((t) => t.id === 'app') ? (
        <p className="y-say">Your wallet must approve this device before its first order.</p>
      ) : null}
      {list && !list.length ? <p className="y-say">No program has a key.</p> : null}
      {list && p?.can('make key') ? <Press press={() => go({ do: 'make key' })}>Make a key for a program</Press> : null}
      {list && list.length > 1 ? (
        <Press quiet press={() => go({ do: 'end all keys' })}>
          End all keys
        </Press>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- who is in

const isPhone = (d: Device): boolean => /iPhone|iPad|Android/.test(d.name);
export function In({ go }: { go: Go }): JSX.Element {
  const p = usePlug().person,
    d = useKnown(p?.devices),
    now = useNow(30_000),
    [out, put] = useState<Readonly<Record<string, string>>>({});
  if (!d) return <Why what="Who is signed in" of={[p?.devices]} />;
  const list = [...d.list].sort((a, b) => Number(b.unseen) - Number(a.unseen) || Number(b.here) - Number(a.here) || b.used - a.used),
    end = (id: string): void => {
      put((was) => ({ ...was, [id]: 'Signing out…' }));
      void p!
        .do({ do: 'sign out device', id })
        .then((a) => put((was) => ({ ...was, [id]: a.result === 'done' ? 'Signed out' : 'words' in a ? a.words : '' })));
    };
  return (
    <div className="y-rows">
      {list.length ? null : <p className="y-say">Nobody. Every device was signed out.</p>}
      {list
        .filter((x) => x.signedIn || x.unseen)
        .map((x) => {
          const said = out[x.id];
          return (
            <div key={x.id} className={`y-row${x.unseen ? ' new' : ''}`}>
              <Mark of={isPhone(x) ? 'phone' : 'laptop'} />
              <span className="name">
                {x.name}
                <small>
                  {x.here ? 'this one' : `${x.unseen ? 'came in' : 'used'} ${ago(x.used, now)}`}
                  {x.country ? `, ${x.country}` : ''}
                </small>
              </span>
              {said ? (
                <span className="end" role="status">
                  {said}
                </span>
              ) : x.unseen ? (
                <span className="y-row-acts">
                  <Press quiet small press={() => go({ do: 'that was me', id: x.id })}>
                    Mine
                  </Press>
                  <Press quiet small press={() => go({ do: 'forget device', id: x.id })}>
                    Not mine
                  </Press>
                </span>
              ) : (
                <Press quiet small label={`Sign out ${x.name}`} press={() => (x.here ? go({ do: 'sign out' }) : end(x.id))}>
                  Sign out
                </Press>
              )}
            </div>
          );
        })}
    </div>
  );
}
/** How many others there are, and the one press that ends them all. */
export function Others({ go }: { go: Go }): JSX.Element | null {
  const n = useKnown(usePlug().person?.devices)?.list.filter((x) => x.signedIn && !x.here).length ?? 0;
  return n > 0 ? (
    <Press quiet small press={() => go({ do: 'sign out the others' })}>
      {n === 1 ? 'Sign out the other one' : `Sign out the ${n} others`}
    </Press>
  ) : null;
}

// ---------------------------------------------------------------- when something is wrong

export function Trouble({ go }: { go: Go }): JSX.Element {
  const p = usePlug().person,
    s = useKnown(p?.security),
    st = useKnown(p?.standing),
    broken = st?.brokenInto,
    left = midway(st);
  return (
    <div className="y-trouble">
      {broken ? (
        <div className="y-rows">
          {left
            ? broken.todo.map((t) => (
                <Row
                  key={t.what}
                  face={t.done ? 'check' : 'alarm'}
                  className={t.done ? 'did' : ''}
                  name={nameOf(t, s)}
                  end={t.done ? when(t.done) : t.what === 'second step' && st?.is === 'frozen' ? 'once it is open' : 'Do it'}
                  {...(t.done || (t.what === 'second step' && st?.is === 'frozen') ? {} : { press: () => go(stepOf(t, s)) })}
                />
              ))
            : null}
          <Row
            face="mail"
            name="Something is missing"
            more="tell us what went"
            end="Write"
            press={() => go({ do: 'tell of stolen money' })}
          />
        </div>
      ) : null}
      <div className="y-doors">
        {st?.is === 'frozen' ? (
          <button type="button" className="press quiet" onClick={() => go({ do: 'unfreeze' })}>
            <Mark of="lock" />
            <span>
              Unfreeze account
              <small>Trading and moving money work again</small>
            </span>
          </button>
        ) : (
          <button type="button" className="press quiet" onClick={() => go({ do: 'freeze' })}>
            <Mark of="cold" />
            <span>
              Freeze everything
              <small>
                {!s
                  ? 'Signs out every device and blocks new activity'
                  : s.canUnfreeze
                    ? 'Signs out every device and blocks new activity until you unfreeze'
                    : 'Signs out every device and blocks new activity. Only Support can unfreeze it'}
              </small>
            </span>
          </button>
        )}
        {left ? null : (
          <button type="button" className="press quiet" onClick={() => go({ do: 'someone got in' })}>
            <Mark of="alarm" />
            <span>
              Somebody got in
              <small>Signs them out and checks your account with you step by step</small>
            </span>
          </button>
        )}
      </div>
      <KeptTrouble go={go} />
    </div>
  );
}

// ---------------------------------------------------------------- what happened to the account itself

export function Log({ most = 40 }: { most?: number }): JSX.Element {
  const p = usePlug().person,
    all = useKnown(p?.happened);
  if (!all?.length) return <Why what="What happened to your account" of={[p?.happened]} none="Nothing has happened to it yet." />;
  // The same thing on the same day from the same device is one line that says how often.
  const lines: { one: (typeof all)[number]; times: number }[] = [];
  for (const one of all) {
    const last = lines.at(-1);
    if (
      last &&
      last.one.words === one.words &&
      last.one.device === one.device &&
      new Date(last.one.at).toDateString() === new Date(one.at).toDateString()
    )
      last.times++;
    else lines.push({ one, times: 1 });
  }
  return (
    <div className="y-rows log">
      {lines.slice(0, most).map(({ one, times }) => (
        <div key={one.id} className="y-row">
          <span className="name">
            {one.words}
            {one.device || times > 1 ? <small>{[one.device, times > 1 ? `${times} times` : ''].filter(Boolean).join(', ')}</small> : null}
          </span>
          <span className="end">{when(one.at)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- how others see them, and how the app looks to them

/** By which ways it reaches them now, in a word or two. Push and Telegram carry only their own urgent notices, not general categories. */
const toldOf = ({ ways, about }: Told): string => {
  const out = ways.filter((w) => w.way !== 'app' && w.way !== 'telegram' && w.way !== 'push' && w.state === 'on').length,
    off = about.filter((a) => !a.on.length).length;
  return `${out ? `in the app and ${out} more` : 'in the app'}${off ? `, ${off} off` : ''}`;
};
/** A real public account to look at. They stay here until it is read, and why it can't be is said here. */
function Borrow({ borrow, home }: { borrow: NonNullable<CopyPart['borrow']>; home: () => void }): JSX.Element {
  const [says, say] = useState<string | null>(null),
    [busy, wait] = useState(false);
  const press = async (): Promise<void> => {
    if (busy) return;
    wait(true);
    say(null);
    try {
      const end = await borrow(pageNow());
      if ('words' in end) return say(end.words);
      home();
      end.show();
    } catch {
      say('That account can’t be read right now. Try again.');
    } finally {
      wait(false);
    }
  };
  return (
    <Row
      face="find"
      name={PUBLIC_ACCOUNT}
      more={<span role="status">{busy ? 'Reading it…' : (says ?? 'View only. Your own account doesn’t change')}</span>}
      press={() => void press()}
    />
  );
}
/** `apart`: who may act for them stands in a card of its own beside this one. */
export function You({ go, apart = false }: { go: Go; apart?: boolean }): JSX.Element {
  const { plug, home } = useContext(HouseIs),
    who = useKnown(plug.who),
    copy = plug.copy;
  const look = useLook(),
    hidden = useHidden(),
    acting = useActing(),
    language = appLanguage(),
    p = plug.person,
    telling = useKnown(p?.telling),
    answered = useAnswered();
  return (
    <div className="y-rows">
      <Name go={go} />
      <Wallet />
      {home && copy && plug.mode === 'practice' && who?.as === 'person' && !who.next?.wallet ? (
        <>
          {copy.borrow ? <Borrow borrow={copy.borrow} home={home} /> : null}
          <Row face="eye" name="First look" more="Open the starting screen on Home" press={() => firstLook(copy, home)} />
        </>
      ) : null}
      {p?.keys && !apart ? (
        <Row
          face="key"
          name="Who may act for you"
          more="keys, your AI, your devices and stops"
          end={acting === null ? '…' : acting || 'nobody'}
          press={() => go({ do: 'keys' })}
        />
      ) : null}
      {hidden ? (
        <Row
          face={hidden.on ? 'closed' : 'eye'}
          name="Hide my amounts"
          more="in every room, on this device"
          end={<Switch on={hidden.on} />}
          press={hidden.turn}
        />
      ) : null}
      <Row face="tongue" name="Language" end={NAMES[language]} press={() => choose(nextLanguage(language), true)} />
      {telling ? <Row face="bell" name="Notifications" end={toldOf(telling)} press={() => go({ do: 'telling' })} /> : null}
      {p?.letters ? (
        <Row face="mail" name="Write to us" more="read by our team" end={answered} press={() => go({ do: 'letters' })} />
      ) : null}
      {plug.mode === 'watching' ? null : (
        <Row
          face="what"
          name="The money here"
          more="from us, not real money. Prices are real"
          {...(plug.runs ? { end: 'Get more', press: () => go({ do: 'dollars' }) } : {})}
        />
      )}
      <Row face="drop" name="Colour of the app" end={TONES.find((t) => t.id === look.tone)?.name ?? 'Your own'} press={() => turn(true)} />
      {around.offers() ? <Row face="eye" name="Show me around" more="five short pages" press={() => around.show()} /> : null}
      {plug.nextDoor ? <Next of={plug.nextDoor} /> : null}
      {p?.inviting && p.can('make my link') ? (
        <Row face="person" name="Bring a friend" more="a link that opens an account" press={() => go({ do: 'invite' })} />
      ) : null}
      {p?.data ? <Row face="copy" name="Download my data" press={() => go({ do: 'my data' })} /> : null}
      <Row face="out" name="Sign out" press={() => go({ do: 'sign out' })} />
      {p?.can('close account') ? <Leaving go={go} /> : null}
    </div>
  );
}
const DOORS: Readonly<Record<string, MarkOf>> = { record: 'find', payouts: 'wallet', desks: 'person' };
/** Our pages beside the app, while they run. Each opens beside this one. */
function Next({ of }: { of: NonNullable<Plug['nextDoor']> }): JSX.Element {
  useLive(of);
  return (
    <>
      {pagesNextDoor(of).map(({ name, title, does, open, off }) => (
        <Row key={name} face={DOORS[name] ?? 'go'} name={title} more={off ?? does} {...(open ? { end: 'Open', press: open } : {})} />
      ))}
    </>
  );
}
/** How many of their letters wait for them, or what the row does. */
function useAnswered(): string {
  const n = useKnown(usePlug().person?.letters?.list)?.filter((x) => x.is === 'answered').length ?? 0;
  return n ? (n === 1 ? 'we answered' : `${n} answers`) : 'Open';
}
/** The way to close it, or the way back while it closes. */
function Leaving({ go }: { go: Go }): JSX.Element {
  const closing = useKnown(usePlug().person?.standing)?.closing;
  return closing ? (
    <Row face="clock" name="Keep my account" more={`closes on ${day(closing.on)}`} press={() => go({ do: 'keep account' })} />
  ) : (
    <Row face="cross" name="Close my account" press={() => go({ do: 'close account' })} />
  );
}
/** The wallet they trade from. What can be done with it stands on a card of its own. */
function Wallet(): JSX.Element | null {
  const p = usePlug().person,
    it = useKnown(p?.wallets);
  if (!p?.wallets || !p.picking) return null;
  const { picking } = p,
    one = it?.here.find((x) => x.used),
    address = it ? (it.used ?? it.made?.address) : null;
  return (
    <Row
      face="wallet"
      name="Your wallet"
      {...(address ? { more: `${address.slice(0, 6)}…${address.slice(-4)}${one && !one.ours ? `, ${one.name}` : ''}` } : {})}
      end={!it ? '…' : address ? 'Open' : 'Make one'}
      press={() => picking.set(true)}
    />
  );
}
function Name({ go }: { go: Go }): JSX.Element {
  const p = usePlug().person,
    me = useKnown(p?.me),
    [said, say] = useState<{ find?: string; id?: string }>({});
  if (!me) return <Why what="Your name" of={[p?.me]} />;
  const find = (): void => {
    if (said.find === '…') return;
    say({ ...said, find: '…' });
    void p!
      .do({ do: 'be findable', on: !me.findable })
      .then((a) => say((was) => ({ ...was, find: a.result === 'done' || !('words' in a) ? '' : a.words })));
  };
  return (
    <>
      <Row face="person" name={me.handle} more="the name others see" end="Change" press={() => go({ do: 'change handle' })} />
      <Row
        face="find"
        name="Others can find me by it"
        {...(said.find && said.find !== '…' ? { more: said.find } : {})}
        end={<Switch on={me.findable} />}
        press={find}
      />
      <Row
        face="copy"
        name="Your account number"
        more="when you write to us"
        end={said.id ?? 'Copy'}
        press={() =>
          void navigator.clipboard.writeText(me.id).then(
            () => say((was) => ({ ...was, id: 'Copied' })),
            () => say((was) => ({ ...was, id: 'Not allowed here' })),
          )
        }
      />
    </>
  );
}
