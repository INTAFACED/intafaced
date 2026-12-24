/** Getting back in: which way is lost, and one card for each. What a stranger may not learn, no card says. */
import { useId, useState, type JSX, type ReactNode } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Door, Person } from '../../plug/person.ts';
import { hour, when } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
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
      <Main>Back to signing in</Main>
    </form>
  );
}
const ToSignIn = ({ turn }: { turn: Turn }): JSX.Element => (
  <button type="button" className="dr-text" onClick={() => turn()}>
    Sign in
  </button>
);

const WAYS: readonly { to: DoorPart; icon: 'password' | 'person' | 'phone' | 'frozen' | 'mail'; name: string; says: string }[] = [
  { to: 'password', icon: 'password', name: 'My password', says: 'We mail you a reset link' },
  { to: 'handle', icon: 'person', name: 'My handle', says: 'We mail it to you' },
  { to: 'second step', icon: 'phone', name: 'My authenticator', says: 'And its recovery codes' },
  { to: 'frozen', icon: 'frozen', name: 'My account is frozen', says: 'Ask for a review' },
  { to: 'write', icon: 'mail', name: 'Something else', says: 'A person answers by mail' },
];
function Help({ turn }: Card): JSX.Element {
  return (
    <form>
      <Head title="What did you lose?" back={() => turn()} />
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
          Someone else got in?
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
      <Head title="A new password" back={() => turn('help')}>
        We mail you a link to choose one. Every other device is signed out then, and your money stays where it is.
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
      <Main busy={busy}>{busy ? 'Sending…' : 'Mail me a link'}</Main>
      <footer>
        <span>A passkey or a mailed code works without it</span>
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
      <Head title="Look in your mail" back={() => void enter({ do: 'step back' })}>
        If <b>{at.sentTo}</b> has an account, a link is on its way{at.until ? `, good until ${when(at.until)}` : ''}. Press it, or paste its
        code here.
      </Head>
      <Text
        label="Code from the mail"
        value={code}
        set={type(setCode)}
        wrong={no?.field === 'code'}
        busy={busy}
        autoComplete="off"
        maxLength={200}
      />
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
  if (said) return <Went title="Look in your mail" words={said} turn={turn} />;
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'forgot handle', email })))}>
      <Head title="Your handle" back={() => turn('help')}>
        We mail it to the address on your account. You can also sign in with that address.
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
      <Main busy={busy}>{busy ? 'Sending…' : 'Mail me my handle'}</Main>
      <footer>
        <span>We never say here whether an account exists</span>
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
      <div className="dr-ways">
        <button type="button" className="press quiet" disabled={busy} onClick={passkey}>
          <Icon of="passkey" />
          Use a passkey instead
        </button>
      </div>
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
        And its recovery codes too? Prove that it’s you, and we remove both. Every device is signed out then.
      </Head>
      <dl className="dr-what">
        <dt>Stays</dt>
        <dd>Your password, your passkeys and your money</dd>
        <dt>When</dt>
        <dd>
          {takes
            ? `After ${takes}, counted from a code we mail you`
            : wait.is === 'known'
              ? 'We haven’t set how long the wait is, so write to us instead'
              : 'After a wait. You see how long before it begins'}
        </dd>
        <dt>Hears of it</dt>
        <dd>Every mail address you confirmed here</dd>
        <dt>Can stop it</dt>
        <dd>Any device that is signed in, until it is done</dd>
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
        {busy ? 'Looking…' : 'Mail me a code'}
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
      <Head title="Is it you?" back={() => void enter({ do: 'step back' })}>
        We sent 6 digits to <b>{at.sentTo}</b>. With them the wait begins, and your authenticator is removed{' '}
        {at.waits ? `after ${at.waits}` : 'when it is over'}.
      </Head>
      <Digits
        label="The 6 digits"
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
        {busy ? 'Checking…' : 'Start the wait'}
      </Main>
      <footer>
        <span>Good until {hour(at.until)}</span>
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Another code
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
      <Head title="The wait has begun">
        Your authenticator and its recovery codes are removed on <b>{`${when(at.until)}, ${hour(at.until)}`}</b>. Every device is signed out
        then. Sign in with your password or a passkey, and set up a new one.
      </Head>
      <p className="dr-said" role="status">
        We mailed {at.told.join(', ')}. {at.words}
      </p>
      <Main>Back to signing in</Main>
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
  if (said) return <Went title="We review it" words={said} turn={turn} />;
  return (
    <form className="dr-tall" noValidate onSubmit={submit(() => void (busy || give({ do: 'appeal', name, password, words })))}>
      <Head title="Your account is frozen" back={() => turn('help')}>
        If we froze it and that is wrong, say why, and we review it. Your password shows that it’s you and doesn’t sign you in.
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
  if (said) return <Went title="Look in your mail" words={said} turn={turn} />;
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'write to us', email, words })))}>
      <Head title="Write to us" back={() => turn('help')}>
        A person answers by mail, and checks that it’s you before anything on your account changes.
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
      <Main busy={busy}>{busy ? 'Sending…' : 'Send it'}</Main>
      <footer>
        <span>Never write a password here</span>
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
        <Head title="This link is over">{at.dead}</Head>
        <Main>{fresh ? 'Mail me a new one' : 'Write to us'}</Main>
        {out}
      </form>
    );
  return (
    <form noValidate onSubmit={submit(() => void (busy || give({ do: 'use the link', ...(fresh ? { password } : {}) })))}>
      <Head title={fresh ? 'Choose a new password' : 'Take your account back'}>{at.words}</Head>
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
      <Main busy={busy}>{busy ? 'Saving…' : fresh ? 'Save it' : 'Take it back'}</Main>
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
