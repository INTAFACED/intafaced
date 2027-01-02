/** Getting back in: which way is lost, and one card for each. What a stranger may not learn, no card says. */
import { useId, useState, type JSX, type ReactNode } from 'react';
import { isAppWithoutPasskeys } from '../../../shared/passkeys-here.ts';
import { known, useLive } from '../../base/use-live.ts';
import type { Door, Person } from '../../plug/person.ts';
import { hour, when } from '../../base/locale.ts';
import type { AtDoor, DoorPart } from './index.tsx';
import { Digits } from './digits.tsx';
import { Again, Head, Icon, Main, Refusal, Secret, submit, SAFE, useOrder, type Enter } from './parts.tsx';

/** To a page of the door; none is signing in. `going`: where signing in leads from now on. */
export type Turn = (part?: DoorPart, going?: string) => void;
type At<K extends Door['at']> = Extract<Door, { at: K }>;
interface Card {
  enter: Enter;
  turn: Turn;
}

function Text({
  label,
  value,
  set,
  wrong,
  busy,
  first,
  ...more
}: {
  label: string;
  value: string;
  set(v: string): void;
  wrong: boolean;
  busy: boolean;
  /** Where a keyboard is at hand, it is ready to type in. */ first?: boolean;
  type?: 'email' | 'text';
  autoComplete?: string;
  maxLength?: number;
}): JSX.Element {
  const id = useId();
  return (
    <div className={`field dr-field${wrong ? ' wrong' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        placeholder=" "
        maxLength={320}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...more}
        inputMode={more.type === 'email' ? 'email' : undefined}
        autoFocus={first && matchMedia('(pointer: fine)').matches}
        readOnly={busy}
        aria-invalid={wrong}
        value={value}
        onChange={(e) => set(e.currentTarget.value)}
      />
    </div>
  );
}
function Words({
  label,
  value,
  set,
  wrong,
  busy,
  most,
}: {
  label: string;
  value: string;
  set(v: string): void;
  wrong: boolean;
  busy: boolean;
  most: number;
}): JSX.Element {
  const id = useId();
  return (
    <div className={`field dr-field dr-words${wrong ? ' wrong' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        placeholder=" "
        maxLength={most}
        readOnly={busy}
        aria-invalid={wrong}
        value={value}
        onChange={(e) => set(e.currentTarget.value)}
      />
    </div>
  );
}
/** It went out. The words are the same whether or not an account stands behind the address. */
function Went({ title, words, turn }: { title: string; words: string; turn: Turn }): JSX.Element {
  return (
    <form onSubmit={submit(() => turn())}>
      <Head title={title} />
      <p className="dr-said" role="status">
        {words}
      </p>
      <Main>Back to sign in</Main>
    </form>
  );
}
const ToSignIn = ({ turn }: { turn: Turn }): JSX.Element => (
  <button type="button" className="dr-text" onClick={() => turn()}>
    Sign in
  </button>
);

const WAYS: readonly { to: DoorPart; icon: 'password' | 'person' | 'phone' | 'frozen' | 'mail'; name: string; says: string }[] = [
  { to: 'password', icon: 'password', name: 'My password', says: 'Get a reset link by email' },
  { to: 'handle', icon: 'person', name: 'My handle', says: 'Get your handle by email' },
  { to: 'second step', icon: 'phone', name: 'My authenticator', says: 'Lost access and recovery codes' },
  { to: 'frozen', icon: 'frozen', name: 'My account is frozen', says: 'Ask for a review' },
  { to: 'write', icon: 'mail', name: 'Something else', says: 'Contact support by email' },
];
function Help({ turn }: Card): JSX.Element {
  return (
    <form>
      <Head title="Sign-in help" back={() => turn()} />
      <ul className="dr-lost">
        {WAYS.map(({ to, icon, name, says }) => (
          <li key={to}>
            <button type="button" className="item" onClick={() => turn(to)}>
              <Icon of={icon} />
              <b>{name}</b>
              <span>{says}</span>
            </button>
          </li>
        ))}
      </ul>
      <footer>
        <button type="button" className="dr-text" onClick={() => turn(undefined, SAFE.gotIn)}>
          Unauthorized access?
        </button>
        <ToSignIn turn={turn} />
      </footer>
    </form>
  );
}

function Forgot({ enter, turn }: Card): JSX.Element {
  const [email, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'forgot password', email })))}>
      <Head title="Reset password" back={() => turn('help')}>
        Use the link in your email to reset your password. This signs you out on all other devices.
      </Head>
      <Text
        label="Email"
        first
        type="email"
        autoComplete="username"
        value={email}
        set={(v) => {
          clear();
          set(v);
        }}
        wrong={no?.field === 'email'}
        busy={busy}
      />
      <Refusal no={no} />
      <Main busy={busy}>{busy ? 'Sending…' : 'Send reset link'}</Main>
      <footer>
        <span>
          {isAppWithoutPasskeys() ? 'You can also sign in with an email code' : 'You can also sign in with a passkey or email code'}
        </span>
        <ToSignIn turn={turn} />
      </footer>
    </form>
  );
}
function NewPassword({ at, enter }: { at: At<'new password'>; enter: Enter }): JSX.Element {
  const [code, setCode] = useState(''),
    [password, setPassword] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits === 'set a new password';
  const type = (set: (v: string) => void) => (v: string) => {
    clear();
    set(v);
  };
  return (
    <form noValidate onSubmit={submit(() => void (waits ?? give({ do: 'set a new password', code, password })))}>
      <Head title="Check your email" back={() => void enter({ do: 'step back' })}>
        If <b>{at.sentTo}</b> has an account, we’ll email a reset link.{at.until ? ` It expires ${when(at.until)}.` : ''} Open the link or
        paste the code here.
      </Head>
      <Text
        label="Reset code"
        value={code}
        set={type(setCode)}
        wrong={no?.field === 'code'}
        busy={busy}
        autoComplete="off"
        maxLength={200}
      />
      {/* Whose password it is, as in about.tsx. */}
      <input name="username" autoComplete="username" value={at.sentTo} readOnly hidden />
      <Secret label="New password" value={password} set={type(setPassword)} wrong={no?.field === 'password'} busy={busy} fresh />
      <Refusal no={no} />
      <Main busy={busy}>{busy ? 'Saving…' : 'Save and sign in'}</Main>
      <footer>
        <Again from={at.againAt} give={() => void give({ do: 'send it again' })} waits={waits === 'send it again'} />
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Another address
        </button>
      </footer>
    </form>
  );
}
function Handle({ enter, turn }: Card): JSX.Element {
  const [email, set] = useState(''),
    { no, said, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  if (said) return <Went title="Check your email" words={said} turn={turn} />;
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'forgot handle', email })))}>
      <Head title="Your handle" back={() => turn('help')}>
        Enter your account email to get your handle. You can also sign in with that email.
      </Head>
      <Text
        label="Email"
        first
        type="email"
        autoComplete="email"
        value={email}
        set={(v) => {
          clear();
          set(v);
        }}
        wrong={no?.field === 'email'}
        busy={busy}
      />
      <Refusal no={no} />
      <Main busy={busy}>{busy ? 'Sending…' : 'Email my handle'}</Main>
      <footer>
        <span>This page won’t show whether an account exists</span>
        <ToSignIn turn={turn} />
      </footer>
    </form>
  );
}

/** Two ways to show who they are: the password they typed, or a passkey. */
function Proof({ busy, passkey, children }: { busy: boolean; passkey(): void; children: ReactNode }): JSX.Element {
  return (
    <>
      <Main busy={busy}>{children}</Main>
      {isAppWithoutPasskeys() ? null : (
        <div className="dr-ways">
          <button type="button" className="press quiet" disabled={busy} onClick={passkey}>
            <Icon of="passkey" />
            Use a passkey instead
          </button>
        </div>
      )}
    </>
  );
}
function LostSecond({ enter, turn, removal }: Card & { removal: Person['removal'] }): JSX.Element {
  const wait = useLive(removal),
    takes = known(wait);
  const [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const type = (set: (v: string) => void) => (v: string) => {
    clear();
    set(v);
  };
  return (
    <form className="dr-tall" noValidate onSubmit={submit(() => void (busy || give({ do: 'lost my second step', name, password })))}>
      <Head title="Lost your authenticator?" back={() => turn('help')}>
        If you also lost your recovery codes, verify your identity to remove both. Removal signs you out on all devices.
      </Head>
      <dl className="dr-what">
        <dt>Unchanged</dt>
        <dd>Password, passkeys and balances</dd>
        <dt>Waiting period</dt>
        <dd>
          {takes
            ? `${takes} after you enter the email code`
            : wait.is === 'known'
              ? 'Unavailable. Contact support instead.'
              : 'You’ll see the duration before you start'}
        </dd>
        <dt>Notified</dt>
        <dd>All verified email addresses</dd>
        <dt>Cancel</dt>
        <dd>On any signed-in device before removal</dd>
      </dl>
      <Text
        label="Email or handle"
        first
        autoComplete="username"
        value={name}
        set={type(setName)}
        wrong={no?.field === 'name'}
        busy={busy}
      />
      <Secret label="Password" value={password} set={type(setPassword)} wrong={no?.field === 'password'} busy={busy} />
      <Refusal no={no} />
      <Proof busy={busy} passkey={() => void give({ do: 'lost my second step', name })}>
        {busy ? 'Looking…' : 'Send code'}
      </Proof>
      <footer>
        <button type="button" className="dr-text" onClick={() => turn('write')}>
          Write to us
        </button>
        <ToSignIn turn={turn} />
      </footer>
    </form>
  );
}
function ResetCode({ at, enter }: { at: At<'second step reset'>; enter: Enter }): JSX.Element {
  const [code, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const send = async (whole: string): Promise<void> => {
    if (!(await give({ do: 'enter the code', code: whole }))) set('');
  };
  return (
    <form onSubmit={submit(() => void (code.length === 6 && !busy && send(code)))}>
      <Head title="Verify your email" back={() => void enter({ do: 'step back' })}>
        We sent a code to <b>{at.sentTo}</b>. Enter it to start the waiting period. Your authenticator will be removed{' '}
        {at.waits ? `after ${at.waits}` : 'when it is over'}.
      </Head>
      <Digits
        label="6-digit code"
        value={code}
        set={(v) => {
          clear();
          set(v);
        }}
        // Not by itself: it begins something that everyone on the account hears of.
        full={() => undefined}
        wrong={no?.field === 'code'}
        busy={busy}
      />
      <Refusal no={no} />
      <Main busy={busy} off={code.length < 6}>
        {busy ? 'Checking…' : 'Start waiting period'}
      </Main>
      <footer>
        <span>Expires at {hour(at.until)}</span>
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Request another code
        </button>
      </footer>
    </form>
  );
}
function Waits({ at, enter, turn }: Card & { at: At<'second step waits'> }): JSX.Element {
  const back = (): void => {
    void enter({ do: 'step back' });
    turn();
  };
  return (
    <form onSubmit={submit(back)}>
      <Head title="Removal scheduled">
        Your authenticator and recovery codes will be removed on <b>{`${when(at.until)}, ${hour(at.until)}`}</b>. This signs you out on all
        devices. Sign in with your password or a passkey to set up a new authenticator.
      </Head>
      <p className="dr-said" role="status">
        We emailed {at.told.join(', ')}. {at.words}
      </p>
      <Main>Back to sign in</Main>
    </form>
  );
}

function Frozen({ enter, turn }: Card): JSX.Element {
  const [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [words, setWords] = useState(''),
    { no, said, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const type = (set: (v: string) => void) => (v: string) => {
    clear();
    set(v);
  };
  if (said) return <Went title="Review requested" words={said} turn={turn} />;
  return (
    <form className="dr-tall" noValidate onSubmit={submit(() => void (busy || give({ do: 'appeal', name, password, words })))}>
      <Head title="Your account is frozen" back={() => turn('help')}>
        Explain why you think the freeze was a mistake. Your password verifies your identity without signing you in.
      </Head>
      <Text
        label="Email or handle"
        first
        autoComplete="username"
        value={name}
        set={type(setName)}
        wrong={no?.field === 'name'}
        busy={busy}
      />
      <Secret label="Password" value={password} set={type(setPassword)} wrong={no?.field === 'password'} busy={busy} />
      <Words label="Why it should be opened" value={words} set={type(setWords)} wrong={no?.field === 'reason'} busy={busy} most={2000} />
      <Refusal no={no} />
      <Proof busy={busy} passkey={() => void give({ do: 'appeal', name, words })}>
        {busy ? 'Sending…' : 'Ask for a review'}
      </Proof>
      <footer>
        <button type="button" className="dr-text" onClick={() => turn('write')}>
          Write to us
        </button>
        <ToSignIn turn={turn} />
      </footer>
    </form>
  );
}
function Write({ enter, turn }: Card): JSX.Element {
  const [email, setEmail] = useState(''),
    [words, setWords] = useState(''),
    { no, said, waits, give, clear } = useOrder(enter),
    busy = waits !== null;
  const type = (set: (v: string) => void) => (v: string) => {
    clear();
    set(v);
  };
  if (said) return <Went title="Check your email" words={said} turn={turn} />;
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'write to us', email, words })))}>
      <Head title="Write to us" back={() => turn('help')}>
        Support replies by email and verifies your identity before changing your account.
      </Head>
      <Text
        label="Your email"
        first
        type="email"
        autoComplete="email"
        value={email}
        set={type(setEmail)}
        wrong={no?.field === 'email'}
        busy={busy}
      />
      <Words label="What happened" value={words} set={type(setWords)} wrong={no?.field === 'reason'} busy={busy} most={10_000} />
      <Refusal no={no} />
      <Main busy={busy}>{busy ? 'Sending…' : 'Send message'}</Main>
      <footer>
        <span>Never include a password or verification code</span>
        <ToSignIn turn={turn} />
      </footer>
    </form>
  );
}

/** Opened by a link from a mail. Nothing happens before the press, because mail programs open links by themselves. */
function FromMail({ at, enter, turn }: Card & { at: At<'link'> }): JSX.Element {
  const [password, set] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null,
    fresh = at.for === 'new password';
  const anew = (): void => {
    void enter({ do: 'step back' });
    turn(fresh ? 'password' : 'write');
  };
  const leave = (to?: DoorPart): void => {
    void enter({ do: 'step back' });
    turn(to);
  };
  const out = (
    <footer>
      <button type="button" className="dr-text" onClick={() => leave('help')}>
        Something else is lost
      </button>
      <ToSignIn turn={leave} />
    </footer>
  );
  if (at.dead)
    return (
      <form onSubmit={submit(anew)}>
        <Head title="Link unavailable">{at.dead}</Head>
        <Main>{fresh ? 'Request another link' : 'Write to us'}</Main>
        {out}
      </form>
    );
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'use the link', ...(fresh ? { password } : {}) })))}>
      <Head title={fresh ? 'Choose a new password' : 'Recover account'}>{at.words}</Head>
      {fresh ? (
        <Secret
          label="New password"
          value={password}
          set={(v) => {
            clear();
            set(v);
          }}
          wrong={no?.field === 'password'}
          busy={busy}
          fresh
          first={matchMedia('(pointer: fine)').matches}
        />
      ) : null}
      <Refusal no={no} />
      <Main busy={busy}>{busy ? 'Saving…' : fresh ? 'Save password' : 'Remove authenticator'}</Main>
      {out}
    </form>
  );
}

/** The card of a page that helps somebody back in, or null: then the page is one of the ordinary ways in. */
export function backIn(at: Door, part: DoorPart | undefined, { enter, removal }: AtDoor, turn: Turn): JSX.Element | null {
  switch (at.at) {
    case 'link':
      return <FromMail at={at} enter={enter} turn={turn} />;
    case 'new password':
      return <NewPassword key={at.sentTo} at={at} enter={enter} />;
    case 'second step reset':
      return <ResetCode at={at} enter={enter} />;
    case 'second step waits':
      return <Waits at={at} enter={enter} turn={turn} />;
    case 'name':
      break;
    default:
      return null;
  }
  const card = { enter, turn };
  switch (part) {
    case 'help':
      return <Help {...card} />;
    case 'password':
      return <Forgot {...card} />;
    case 'handle':
      return <Handle {...card} />;
    case 'second step':
      return <LostSecond {...card} removal={removal} />;
    case 'frozen':
      return <Frozen {...card} />;
    case 'write':
      return <Write {...card} />;
    default:
      return null;
  }
}
