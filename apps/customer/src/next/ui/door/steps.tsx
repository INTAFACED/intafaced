/** What stands at the door, one step at a time. Each step has one thing to do, in white; the other ways stand beside it, and a refusal stands at the field it is about. */
import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { isAppWithoutPasskeys } from '../../../shared/passkeys-here.ts';
import type { Door, Proof } from '../../plug/person.ts';
import { hour } from '../../base/locale.ts';
import { About } from './about.tsx';
import { backIn, type Turn } from './back-in.tsx';
import { Digits } from './digits.tsx';
import type { AtDoor, DoorPart, In } from './index.tsx';
import { Again, Head, Icon, Main, Refusal, Secret, submit, SAFE, useOrder, type Enter } from './parts.tsx';
import { typed } from './typed.ts';

/** An address, a phone number or a handle, in one field. */
function NameField({
  label = 'Email, phone or handle',
  value,
  set,
  wrong,
  busy,
  first,
}: {
  label?: string;
  value: string;
  set(v: string): void;
  wrong: boolean;
  busy: boolean;
  first: boolean;
}): JSX.Element {
  const el = useRef<HTMLInputElement>(null);
  // On a phone the keyboard would lie over half the page before anybody asked for it.
  useLayoutEffect(() => {
    if (first && matchMedia('(pointer: fine)').matches) el.current?.focus();
  }, [first]);
  return (
    <label className={`field dr-field${wrong ? ' wrong' : ''}`}>
      <span>{label}</span>
      <input
        ref={el}
        name="username"
        placeholder=" "
        value={value}
        onChange={(e) => set(e.currentTarget.value)}
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        inputMode="email"
        enterKeyHint="go"
        maxLength={320}
        readOnly={busy}
        aria-invalid={wrong}
      />
    </label>
  );
}

type Help = (to: DoorPart) => void;
type AtName = { at: Extract<Door, { at: 'name' }>; enter: Enter; turn: Turn };
function Name({
  at,
  enter,
  turn,
  gotIn,
  link,
}: AtName & {
  /** Somebody else is in their account: that is what they sign in for. */ gotIn: boolean;
  /** A payment link brought them. */ link: boolean;
}): JSX.Element {
  const [name, setName] = useState(() => typed.name),
    [password, setPassword] = useState(''),
    [by, choose] = useState<'code' | 'password'>('code'),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const type = (set: (v: string) => void) => (v: string) => {
    clear();
    set(v);
  };
  const secret = by === 'password';
  return (
    <form
      onSubmit={submit(() => {
        if (!busy) void give(secret ? { do: 'use a password', name, password } : { do: 'send a code', to: name });
      })}
    >
      <Head
        title={gotIn ? 'Unauthorized access?' : at.ended ? 'You’re signed out here' : 'Sign in'}
        back={secret ? () => choose('code') : undefined}
      >
        {gotIn
          ? 'Sign in to freeze your account and sign out all devices.'
          : secret
            ? 'Enter your password.'
            : at.ended
              ? 'Freezing the account signed out every device. Sign in to continue.'
              : link
                ? 'Sign in to open your payment link.'
                : 'We’ll email you a sign-in code.'}
      </Head>
      <NameField
        value={name}
        set={type((v) => {
          typed.name = v;
          setName(v);
        })}
        wrong={no?.field === 'name'}
        busy={busy}
        first={!secret}
      />
      {secret ? (
        <Secret
          label="Password"
          value={password}
          set={type(setPassword)}
          wrong={no?.field === 'password'}
          busy={busy}
          most={1024}
          first={name.trim() !== ''}
        />
      ) : null}
      <Refusal no={no ?? at.said ?? null} good={!no && at.good} />
      <Main busy={busy}>
        {waits === 'send a code' ? 'Sending…' : waits === 'use a password' ? 'Checking…' : secret ? 'Sign in' : 'Send code'}
      </Main>
      <div className="dr-ways" role="group" aria-label="Other ways to sign in">
        {isAppWithoutPasskeys() ? null : (
          <button
            type="button"
            className="press quiet"
            onClick={() => void give({ do: 'use a passkey', name })}
            aria-busy={waits === 'use a passkey'}
          >
            <Icon of="passkey" />
            Passkey
          </button>
        )}
        <button
          type="button"
          className="press quiet"
          onClick={() => void give({ do: 'use a wallet' })}
          aria-busy={waits === 'use a wallet'}
        >
          <Icon of="wallet" />
          Wallet
        </button>
        {secret ? null : (
          <button
            type="button"
            className="press quiet"
            onClick={() => {
              clear();
              choose('password');
            }}
          >
            <Icon of="password" />
            Password
          </button>
        )}
      </div>
      <footer>
        <button type="button" className="dr-text" onClick={() => turn(secret ? 'password' : 'help')}>
          {secret ? 'Forgot your password?' : 'Can’t get in?'}
        </button>
        <button type="button" className="dr-text" onClick={() => turn('new')}>
          Create an account
        </button>
      </footer>
    </form>
  );
}

/** Making an account begins like signing in, with an address and a code: only the right code says whether the address is new. */
function Fresh({ at, enter, turn, brings, link }: AtName & { brings: boolean; link: boolean }): JSX.Element {
  const [email, setEmail] = useState(
      // Typed under "Sign in" a moment ago, it doesn't have to be typed again. A handle or a number makes no account.
      () => new URLSearchParams(location.search).get('email')?.slice(0, 320) ?? (typed.name.includes('@') ? typed.name : ''),
    ),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  return (
    <form onSubmit={submit(() => void (busy || give({ do: 'send a code', to: email, fresh: true })))}>
      <Head title="Create your account">
        {at.invite
          ? at.invite.words
          : link
            ? 'Create an account to open your payment link.'
            : brings
              ? 'Trade on a copy. Your Hyperliquid account stays read-only.'
              : 'We’ll send a code to this email.'}
      </Head>
      <NameField
        label="Email"
        value={email}
        set={(v) => {
          clear();
          typed.name = v;
          setEmail(v);
        }}
        wrong={no?.field === 'name'}
        busy={busy}
        first
      />
      <Refusal no={no ?? at.said ?? null} />
      <Main busy={busy}>{busy ? 'Sending…' : 'Send code'}</Main>
      <ol className="dr-path">
        <li>
          <Icon of="mail" />
          <b>Verify email</b> Enter the 6-digit code.
        </li>
        <li>
          <Icon of="person" />
          <b>About you</b>
          <span>If asked, enter your personal details and choose a password.</span>
        </li>
        <li>
          <Icon of="wallet" />
          <b>Your wallet</b> We make one for you. You can connect your own later.
        </li>
      </ol>
      <footer>
        <span>Have an account?</span>
        <button type="button" className="dr-text" onClick={() => turn()}>
          Sign in
        </button>
      </footer>
    </form>
  );
}

function Code({
  at,
  enter,
  fresh,
}: {
  at: Extract<Door, { at: 'code' }>;
  enter: Enter;
  /** They came to make an account, and nobody knows yet whether they have one: the code says so. */ fresh: boolean;
}): JSX.Element {
  const [code, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits === 'enter the code';
  const send = async (whole: string): Promise<void> => {
    if (!(await give({ do: 'enter the code', code: whole }))) set('');
  };
  return (
    <form onSubmit={submit(() => void (code.length === 6 && !busy && send(code)))}>
      <Head title="Enter verification code" back={() => void enter({ do: 'step back' })}>
        {/@/.test(at.sentTo) ? (
          <>
            We sent a code to <b>{at.sentTo}</b>.
          </>
        ) : (
          <>
            If <b>{at.sentTo}</b> has an account, we sent a code to the registered email.
          </>
        )}{' '}
        Expires at {hour(at.until)}.
      </Head>
      <Digits
        label="6-digit code"
        value={code}
        set={(v) => {
          clear();
          set(v);
        }}
        full={(whole) => void send(whole)}
        wrong={no?.field === 'code'}
        busy={busy}
      />
      <Refusal no={no} />
      <Main busy={busy} off={code.length < 6}>
        {busy ? 'Checking…' : fresh ? 'Verify email' : 'Sign in'}
      </Main>
      <footer>
        <Again from={at.againAt} waits={waits === 'send it again'} give={() => void give({ do: 'send it again' })} />
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          {fresh ? 'Change email' : 'Back to sign in'}
        </button>
      </footer>
    </form>
  );
}

const PROOF: Partial<Record<Proof, string>> = { passkey: 'Passkey', authenticator: 'Authenticator', 'recovery code': 'Recovery code' };
function Second({ at, enter, help }: { at: Extract<Door, { at: 'second step' }>; enter: Enter; help: Help }): JSX.Element {
  const good = isAppWithoutPasskeys() ? at.good.filter((one) => one !== 'passkey') : at.good,
    // Only a passkey finishes it, and this app has none.
    isElsewhere = good.length === 0 && at.good.length > 0;
  const [by, choose] = useState<Proof>(good[0] ?? 'authenticator'),
    [code, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const send = async (whole?: string): Promise<void> => {
    if (!(await give({ do: 'second step', with: by, ...(whole ? { code: whole } : {}) }))) set('');
  };
  const type = (v: string): void => {
    clear();
    set(v);
  };
  if (isElsewhere)
    return (
      <form onSubmit={submit(() => void enter({ do: 'step back' }))}>
        <Head title="Verify your identity">This app can’t use passkeys. Open INTAFACED in your browser to sign in.</Head>
        <Main>Back to sign in</Main>
        <footer>
          <button type="button" className="dr-text" onClick={() => help('second step')}>
            Can’t use these methods?
          </button>
        </footer>
      </form>
    );
  return (
    <form onSubmit={submit(() => void (!busy && send(by === 'passkey' ? undefined : code)))}>
      <Head title="Verify your identity" back={() => void enter({ do: 'step back' })}>
        {by === 'passkey'
          ? 'Use your passkey to finish signing in.'
          : by === 'authenticator'
            ? 'Enter the 6-digit code from your authenticator app.'
            : 'Enter a recovery code. Each code works once.'}
      </Head>
      {by === 'authenticator' ? (
        <Digits
          label="Authenticator code"
          value={code}
          set={type}
          full={(whole) => void send(whole)}
          wrong={no?.field === 'code'}
          busy={busy}
        />
      ) : by === 'recovery code' ? (
        <label className={`field dr-field${no?.field === 'code' ? ' wrong' : ''}`}>
          <span>Recovery code</span>
          <input
            value={code}
            onChange={(e) => type(e.currentTarget.value)}
            placeholder=" "
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={64}
            readOnly={busy}
            autoFocus
          />
        </label>
      ) : null}
      <Refusal no={no} />
      <Main busy={busy} off={by === 'authenticator' ? code.length < 6 : by === 'recovery code' ? !code.trim() : false}>
        {busy ? 'Checking…' : by === 'passkey' ? 'Use your passkey' : 'Sign in'}
      </Main>
      {good.length > 1 ? (
        <div className="dr-ways" role="group" aria-label="Other proofs">
          {good
            .filter((one) => one !== by)
            .map((one) => (
              <button
                key={one}
                type="button"
                className="press quiet"
                onClick={() => {
                  clear();
                  set('');
                  choose(one);
                }}
              >
                {PROOF[one]}
              </button>
            ))}
        </div>
      ) : null}
      <footer>
        <button type="button" className="dr-text" onClick={() => help('second step')}>
          Can’t use these methods?
        </button>
      </footer>
    </form>
  );
}

function NewDevice({ at, enter, help }: { at: Extract<Door, { at: 'new device' }>; enter: Enter; help: Help }): JSX.Element {
  const [code, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const send = async (whole: string): Promise<void> => {
    if (!(await give({ do: 'enter the code', code: whole }))) set('');
  };
  return (
    <form onSubmit={submit(() => void (code.length === 6 && !busy && send(code)))}>
      <Head title="Verify this browser" back={() => void enter({ do: 'step back' })}>
        {at.sentTo ? (
          <>
            We sent a code to <b>{at.sentTo}</b>. You can also approve this sign-in on a device where you’re signed in.
          </>
        ) : (
          'Approve this sign-in on a device where you’re signed in.'
        )}
      </Head>
      {at.sentTo ? (
        <Digits
          label="6-digit code"
          value={code}
          set={(v) => {
            clear();
            set(v);
          }}
          full={(whole) => void send(whole)}
          wrong={no?.field === 'code'}
          busy={busy}
        />
      ) : null}
      <Refusal no={no} />
      {at.sentTo ? (
        <Main busy={busy} off={code.length < 6}>
          {busy ? 'Checking…' : 'Sign in'}
        </Main>
      ) : null}
      <footer>
        <span>Open until {hour(at.until)}</span>
        <button type="button" className="dr-text" onClick={() => help('help')}>
          Can’t get in?
        </button>
      </footer>
    </form>
  );
}

function Stopped({ at, enter, help }: { at: Extract<Door, { at: 'stopped' }>; enter: Enter; help: Help }): JSX.Element {
  return (
    <form onSubmit={submit(() => help('frozen'))}>
      <Head title="Sign-in blocked" back={() => void enter({ do: 'step back' })}>
        {at.words}
      </Head>
      <Main>Ask for a review</Main>
      <footer>
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Another account
        </button>
      </footer>
    </form>
  );
}

/** They are in, and something about their account comes before everything else. */
function Told({ at, goOn }: { at: In; goOn(at: In): void }): JSX.Element {
  const limit = at.limits?.[0];
  return (
    <form onSubmit={submit(() => goOn(at))}>
      {limit ? (
        <Head title="Signed in with restrictions">
          {limit.words} {limit.out.words}
        </Head>
      ) : (
        <Head title="Signed in">
          {at.codesLeft === 0
            ? 'You used your last recovery code. Generate new codes before signing out.'
            : `Recovery code used. ${at.codesLeft} left.`}
        </Head>
      )}
      <Main>Go on</Main>
      <footer>{limit ? <a href={SAFE.security}>Your security</a> : <a href={SAFE.codes}>Make new codes</a>}</footer>
    </form>
  );
}

export function Step({
  at,
  door,
  part,
  turn,
  gotIn,
  goOn,
  brings,
  link,
}: {
  at: Door;
  door: AtDoor;
  part: DoorPart | undefined;
  turn: Turn;
  gotIn: boolean;
  goOn(at: In): void;
  brings: boolean;
  link: boolean;
}): JSX.Element | null {
  const { enter } = door,
    back = backIn(at, part, door, turn);
  if (back) return back;
  /** From the middle of signing in to a page that helps. */
  const help = (to: DoorPart): void => {
    void enter({ do: 'step back', out: true });
    turn(to);
  };
  switch (at.at) {
    case 'name':
      return part === 'new' ? (
        <Fresh at={at} enter={enter} turn={turn} brings={brings} link={link} />
      ) : (
        <Name at={at} enter={enter} turn={turn} gotIn={gotIn} link={link} />
      );
    case 'code':
      return <Code key={at.sentTo} at={at} enter={enter} fresh={part === 'new'} />;
    case 'second step':
      return <Second at={at} enter={enter} help={help} />;
    case 'new device':
      return <NewDevice at={at} enter={enter} help={help} />;
    case 'about you':
      return <About at={at} enter={enter} />;
    case 'stopped':
      return <Stopped at={at} enter={enter} help={help} />;
    case 'in':
      if (at.codesLeft !== undefined || at.limits?.length) return <Told at={at} goOn={goOn} />;
      return (
        <form>
          <Head title="Signed in">Opening your account…</Head>
        </form>
      );
    default:
      return (
        <form className="dr-soon" onSubmit={submit(() => void enter({ do: 'step back' }))}>
          <Head title={part === 'new' ? 'Create your account' : 'Sign in'}>{(at.at === 'outside' && at.said) || 'Checking sign-in…'}</Head>
          <button type="submit" className="press quiet">
            {part === 'new' ? 'Use your email' : 'Sign in another way'}
          </button>
        </form>
      );
  }
}
