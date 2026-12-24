/** What stands at the door, one step at a time. Each step has one thing to do, in white; the other ways stand beside it, and a refusal stands at the field it is about. */
import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { useNow } from '../../base/use-live.ts';
import type { Door, Proof } from '../../plug/person.ts';
import { hour } from '../columns/kit.tsx';
import { About } from './about.tsx';
import { Digits } from './digits.tsx';
import type { In } from './index.tsx';
import { Head, Icon, Main, Refusal, submit, TODAY, useOrder, type Enter } from './parts.tsx';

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

type AtName = { at: Extract<Door, { at: 'name' }>; enter: Enter; swap(): void };
function Name({ at, enter, swap }: AtName): JSX.Element {
  const [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [by, choose] = useState<'code' | 'password'>('code'),
    [shown, show] = useState(false),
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
      <Head title="Sign in" back={secret ? () => choose('code') : undefined}>
        {secret ? 'With the password of your account.' : 'We send you a code. No password needed.'}
      </Head>
      <NameField value={name} set={type(setName)} wrong={no?.field === 'name'} busy={busy} first={!secret} />
      {secret ? (
        <div className={`field dr-field${no?.field === 'password' ? ' wrong' : ''}`}>
          <label htmlFor="dr-password">Password</label>
          <input
            id="dr-password"
            name="password"
            placeholder=" "
            type={shown ? 'text' : 'password'}
            value={password}
            onChange={(e) => type(setPassword)(e.currentTarget.value)}
            autoComplete="current-password"
            enterKeyHint="go"
            maxLength={1024}
            readOnly={busy}
            autoFocus={name.trim() !== ''}
            aria-invalid={no?.field === 'password'}
          />
          <button type="button" aria-label={shown ? 'Hide the password' : 'Show the password'} onClick={() => show(!shown)}>
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
      ) : null}
      <Refusal no={no ?? at.said ?? null} />
      <Main busy={busy}>
        {waits === 'send a code' ? 'Sending…' : waits === 'use a password' ? 'Checking…' : secret ? 'Sign in' : 'Send me a code'}
      </Main>
      <div className="dr-ways" role="group" aria-label="Other ways to sign in">
        <button
          type="button"
          className="press quiet"
          onClick={() => void give({ do: 'use a passkey', name })}
          aria-busy={waits === 'use a passkey'}
        >
          <Icon of="passkey" />
          Passkey
        </button>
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
        <a href={secret ? TODAY.forgot : TODAY.cantGetIn}>{secret ? 'Forgot your password?' : 'Can’t get in?'}</a>
        <button type="button" className="dr-text" onClick={swap}>
          Create an account
        </button>
      </footer>
    </form>
  );
}

/** Making an account begins like signing in, with an address and a code: only the right code says whether the address is new. */
function Fresh({ at, enter, swap }: AtName): JSX.Element {
  const [email, setEmail] = useState(() => new URLSearchParams(location.search).get('email')?.slice(0, 320) ?? ''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  return (
    <form onSubmit={submit(() => void (busy || give({ do: 'send a code', to: email })))}>
      <Head title="Create your account">{at.invite ? at.invite.words : 'Three short steps, and you are in.'}</Head>
      <NameField
        label="Email"
        value={email}
        set={(v) => {
          clear();
          setEmail(v);
        }}
        wrong={no?.field === 'name'}
        busy={busy}
        first
      />
      <Refusal no={no ?? at.said ?? null} />
      <Main busy={busy}>{busy ? 'Sending…' : 'Send me a code'}</Main>
      <ol className="dr-path">
        <li>
          <Icon of="mail" />
          <b>Your address</b> a code by mail shows it is yours
        </li>
        <li>
          <Icon of="person" />
          <b>About you</b> name, birth date and country
        </li>
        <li>
          <Icon of="wallet" />
          <b>Your wallet</b> your own: we can’t open it
        </li>
      </ol>
      <footer>
        <span>Have an account?</span>
        <button type="button" className="dr-text" onClick={swap}>
          Sign in
        </button>
      </footer>
    </form>
  );
}

/** When a new code may be asked for, and the press for it. */
function Again({ from, give, waits }: { from: number; give(): void; waits: boolean }): JSX.Element {
  const left = Math.ceil((from - useNow(1000)) / 1000);
  return (
    <button type="button" className="dr-text" disabled={left > 0 || waits} onClick={give}>
      {left > 0 ? `Send it again in ${left} s` : 'Send it again'}
    </button>
  );
}

function Code({ at, enter }: { at: Extract<Door, { at: 'code' }>; enter: Enter }): JSX.Element {
  const [code, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits === 'enter the code';
  const send = async (whole: string): Promise<void> => {
    if (!(await give({ do: 'enter the code', code: whole }))) set('');
  };
  return (
    <form onSubmit={submit(() => void (code.length === 6 && !busy && send(code)))}>
      <Head title="Type the code" back={() => void enter({ do: 'step back' })}>
        {/@/.test(at.sentTo) ? (
          <>
            We sent 6 digits to <b>{at.sentTo}</b>.
          </>
        ) : (
          <>
            If <b>{at.sentTo}</b> has an account, 6 digits are on their way to it.
          </>
        )}{' '}
        They work until {hour(at.until)}.
      </Head>
      <Digits
        label="The 6 digits"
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
        {busy ? 'Checking…' : 'Sign in'}
      </Main>
      <footer>
        <Again from={at.againAt} waits={waits === 'send it again'} give={() => void give({ do: 'send it again' })} />
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Another address
        </button>
      </footer>
    </form>
  );
}

const PROOF: Partial<Record<Proof, string>> = { passkey: 'Passkey', authenticator: 'Authenticator', 'recovery code': 'Recovery code' };
function Second({ at, enter }: { at: Extract<Door, { at: 'second step' }>; enter: Enter }): JSX.Element {
  const [by, choose] = useState<Proof>(at.good[0] ?? 'authenticator'),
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
  return (
    <form onSubmit={submit(() => void (!busy && send(by === 'passkey' ? undefined : code)))}>
      <Head title="One more step" back={() => void enter({ do: 'step back' })}>
        {by === 'passkey'
          ? 'Your account asks for your passkey too.'
          : by === 'authenticator'
            ? 'The 6 digits your authenticator shows now.'
            : 'One of the recovery codes you kept. It works once.'}
      </Head>
      {by === 'authenticator' ? (
        <Digits
          label="The 6 digits of your authenticator"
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
      {at.good.length > 1 ? (
        <div className="dr-ways" role="group" aria-label="Other proofs">
          {at.good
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
        <a href={TODAY.cantGetIn}>None of them at hand?</a>
      </footer>
    </form>
  );
}

function NewDevice({ at, enter }: { at: Extract<Door, { at: 'new device' }>; enter: Enter }): JSX.Element {
  const [code, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const send = async (whole: string): Promise<void> => {
    if (!(await give({ do: 'enter the code', code: whole }))) set('');
  };
  return (
    <form onSubmit={submit(() => void (code.length === 6 && !busy && send(code)))}>
      <Head title="New on this browser" back={() => void enter({ do: 'step back' })}>
        {at.sentTo ? (
          <>
            We sent 6 digits to <b>{at.sentTo}</b>. Or say yes on a device where you are signed in: this page then opens by itself.
          </>
        ) : (
          'Say yes on a device where you are signed in: this page then opens by itself.'
        )}
      </Head>
      {at.sentTo ? (
        <Digits
          label="The 6 digits"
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
        <a href={TODAY.cantGetIn}>Can’t get in?</a>
      </footer>
    </form>
  );
}

function Stopped({ at, enter }: { at: Extract<Door, { at: 'stopped' }>; enter: Enter }): JSX.Element {
  return (
    <form onSubmit={submit(() => location.assign(TODAY.appeal))}>
      <Head title="This account can’t open" back={() => void enter({ do: 'step back' })}>
        {at.words}
      </Head>
      <Main>Ask us to look again</Main>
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
        <Head title="You are in, with a limit">
          {limit.words} {limit.out.words}
        </Head>
      ) : (
        <Head title="You are in">
          {at.codesLeft === 0
            ? 'That was your last recovery code. Make new ones now, while you can still get in.'
            : `That recovery code is spent. You have ${at.codesLeft} left.`}
        </Head>
      )}
      <Main>Go on</Main>
      <footer>
        <a href={TODAY.security}>{limit ? 'Your security' : 'Make new codes'}</a>
      </footer>
    </form>
  );
}

export function Step({
  at,
  enter,
  making,
  swap,
  goOn,
}: {
  at: Door;
  enter: Enter;
  making: boolean;
  swap(): void;
  goOn(at: In): void;
}): JSX.Element | null {
  switch (at.at) {
    case 'name':
      return making ? <Fresh at={at} enter={enter} swap={swap} /> : <Name at={at} enter={enter} swap={swap} />;
    case 'code':
      return <Code key={at.sentTo} at={at} enter={enter} />;
    case 'second step':
      return <Second at={at} enter={enter} />;
    case 'new device':
      return <NewDevice at={at} enter={enter} />;
    case 'about you':
      return <About at={at} enter={enter} />;
    case 'stopped':
      return <Stopped at={at} enter={enter} />;
    case 'in':
      if (at.codesLeft !== undefined || at.limits?.length) return <Told at={at} goOn={goOn} />;
      return (
        <form>
          <Head title="You are in">Your account opens.</Head>
        </form>
      );
    default:
      return (
        <form className="dr-soon" onSubmit={submit(() => void enter({ do: 'step back' }))}>
          <Head title="Sign in">Looking whether you are known here already.</Head>
          <button type="submit" className="press quiet">
            Sign in another way
          </button>
        </form>
      );
  }
}
