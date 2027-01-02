/**
 * Every change to the account goes through this one form: what it does and takes away, what has to be typed, the proof that it's really them, and
 * what came of it. What is typed in a password or a code field stays in that field: it is read when it is sent and wiped after.
 */
import { useContext, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { openAgainAt } from '../../base/open-again.ts';
import type { Answer, Ask, PersonHere, Proof, Secret } from '../../plug/person.ts';
import { useSpeech } from '../../speech/speech.ts';
import { HouseIs, useKnown, usePlug } from '../columns/kit.tsx';
import { pressedEnter } from '../columns/meant.ts';
import { useOn } from '../columns/kept.ts';
import { useWhy } from '../columns/state.tsx';
import type { Act } from '../columns/trail.ts';
import { Hold } from '../glass/hold.tsx';
import { Mark, Press } from './bits.tsx';
import { LockLine } from './parts.tsx';
import { BeforeOpening, CantStop } from './left.tsx';
import { squareCode } from './qr.ts';
import { deedOf, freezeBehind, midway, passkeyBefore, type Deed, type Field } from './words.ts';

export interface FormProps {
  act: Act;
  phone?: boolean;
  /** Put away: it is done, or they changed their mind. */ back(): void;
  /** Another change takes this one's place. */ go(act: Act): void;
}
const NEW_FIRST = 'identity.self_freeze_lift_new_password',
  /** The proof stood open for too long, and no press can use it any more. */ TOO_LATE = 'next.too_late';
/** What the lock on sign-in changes answers, also where it changed hands after the page was read. Trying again can't help: its line says what does. */
const byLock = (code: string | undefined): boolean => !!code?.startsWith('identity.security_lock');
type Wrong = { words: string; code?: string; field?: string; until?: number } | null;

export function AccountForm({ act: asked, phone, back, go }: FormProps): JSX.Element {
  const plug = usePlug(),
    p = plug.person,
    st = useKnown(p?.standing),
    safe = useKnown(p?.security),
    // After "somebody got in" the ordinary way to a new password doesn't open the account again, so it isn't offered. Nor to somebody who has none to type.
    act: Act =
      asked.do === 'change password' &&
      ((st?.is === 'frozen' && st.brokenInto) || (safe && !safe.ways.some(({ kind }) => kind === 'password')))
        ? { do: 'renew password' }
        : asked,
    devices = useKnown(p?.devices),
    me = useKnown(p?.me),
    keys = useKnown(act.do === 'end key' || act.do === 'end all keys' ? p?.keys : undefined),
    needsActs = !!p?.ready && act.do !== 'sign out',
    actsHere = useKnown(needsActs ? p?.ready : undefined),
    why = useWhy(
      'Your account',
      p?.security,
      ...(act.do === 'end key' || act.do === 'end all keys' ? [p?.keys] : []),
      ...(act.do === 'ask to unlock' ? [p?.standing] : []),
      ...(needsActs ? [p?.ready] : []),
    );
  // What the form is about stays, also when the list it came from changes under it.
  const deed = useRef<Deed | null>(null),
    // An end of keys names them first, so it waits until they are read.
    named = !p?.keys || !!keys || (act.do !== 'end key' && act.do !== 'end all keys'),
    // Whose lock it is and whether the account is frozen decide what may be offered, so neither is guessed while it is on its way.
    lockRead = act.do !== 'ask to unlock' || (!!st && !!safe && safe.lock.is !== 'loading'),
    ready = !!p && named && lockRead && (!needsActs || actsHere === true) && (!!safe || !!deedOf(act, null, null, null)?.always);
  const speech = useSpeech(),
    said = useRef(speech);
  if (ready && (!deed.current || said.current !== speech)) deed.current = deedOf(act, safe, devices, me ?? null, speech);
  said.current = speech;
  const cant = speech.say('This can’t be done here.');
  // In another language one sentence stands for each of the two things that can be the matter.
  if (!p || !ready)
    return (
      <p className="y-say">
        {why === null ? cant : speech.heard(why, /eading /.test(why) ? 'One moment…' : 'Your account can’t be read right now.')}
      </p>
    );
  if (!deed.current) return <p className="y-say">{cant}</p>;
  return <Doing p={p} deed={deed.current} act={act} phone={phone ?? false} back={back} go={go} />;
}

function Doing({ p, deed, act, phone, back, go }: FormProps & { p: PersonHere; deed: Deed; phone: boolean }): JSX.Element {
  // What a freeze says it stops is there once these are read.
  useKnown(usePlug().protected?.accounts);
  const [ask, setAsk] = useState<Ask | null>(null),
    [done, setDone] = useState<{ words: string; once: readonly Secret[]; sure: boolean } | null>(null),
    [busy, setBusy] = useState(false),
    [wrong, setWrong] = useState<Wrong>(null),
    [after, setAfter] = useState(''),
    box = useRef<HTMLFormElement>(null),
    open = useRef<Ask | null>(null),
    on = useRef(true),
    order = useMemo(() => deed.order({}), [deed]),
    lock = useKnown(p.security)?.lock,
    before = p.before(order),
    { href } = useContext(HouseIs),
    speech = useSpeech(),
    { say } = speech,
    behind = freezeBehind(act),
    broken = useRef(midway(useKnown(p.standing))),
    // Opening it after somebody got in signs every device out once more.
    leaves = deed.leaves ?? (order.do === 'unfreeze' && broken.current ? 'sign in' : null),
    door = leaves === 'sign in' ? href?.({ room: 'door', part: 'account' }) : leaves ? href?.({ room: 'home' }) : undefined;
  /** The sign-in here ends with this, and the page is loaded again by itself: then it opens where they can go on. */
  const leaving = (): void => {
    if (door) history.replaceState(history.state, '', door);
  };
  open.current = done ? null : ask;
  const value = (id: string): string => box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${id}"]`)?.value ?? '';
  const heard = (a: Answer): void => {
    // A completed sign-out always reloads to Home even if clearing the session already unmounted this form.
    if (a.result === 'done' && leaves === 'home' && door) return openAgainAt(door);
    if (!on.current) {
      if (a.result === 'asks') p.over(a.ask);
      return;
    }
    setBusy(false);
    if (a.result === 'asks') {
      setWrong(null);
      setAsk(a.ask);
    } else if (a.result === 'done') {
      box.current?.reset();
      // Still here: a visitor may see this front too, and gets Home, not the page of an account that nobody is in.
      if (leaves === 'home' && door) return openAgainAt(door);
      if (leaves === 'sign in') leaving();
      setDone({ words: a.named ? say('Others see you as {name} now.', { name: a.named }) : a.words, once: a.once ?? [], sure: true });
    } else if (a.result === 'unanswered')
      setDone({
        words: speech.heard(a.words, 'No response, so it may have gone through. This list reloads and shows the current state.'),
        once: [],
        sure: false,
      });
    else {
      // Opening it needs a password that was renewed by mail first, or it took too long: the proof waits for nothing any more.
      // And what was typed before the proof and didn't fit is typed again, not proved again.
      if ((a.code === NEW_FIRST || a.code === TOO_LATE || byLock(a.code) || deed.fields?.some((f) => f.id === a.field)) && open.current) {
        p.over(open.current);
        setAsk(null);
      }
      setWrong({
        words: speech.no(a.code, a.words),
        code: a.code,
        ...(a.field ? { field: a.field } : {}),
        ...(a.until ? { until: a.until } : {}),
      });
    }
  };
  const run = (work: Promise<Answer>): void => {
    setBusy(true);
    setWrong(null);
    void work.then(heard);
  };
  const send = (): void => {
    if (busy) return;
    const v = Object.fromEntries((deed.fields ?? []).map((f) => [f.id, value(f.id)]));
    if (leaves === 'home') leaving();
    run(p.do(deed.order({ ...v, after })));
  };
  // Freezing, taking away and the like have nothing to be typed before the proof, so the proof stands there at once.
  useOn([], () => {
    if (deed.asks && !before.refused) send();
    if (!phone) box.current?.querySelector<HTMLElement>('input,textarea')?.focus({ preventScroll: true });
  });
  useEffect(() => {
    on.current = true;
    return () => {
      on.current = false;
      if (open.current) p.over(open.current);
    };
  }, [p]);

  /** What the account lacks for this. Trying again can't help, adding it does. */
  const lacks: { words: string; to: Act } | null =
    wrong?.code === 'next.no_authenticator'
      ? { words: 'Add an authenticator', to: { do: 'add authenticator' } }
      : (wrong?.code === 'next.no_factor' || wrong?.code === 'identity.second_factor_required') && order.do !== 'add passkey'
        ? { words: 'Add a passkey', to: { do: 'add passkey' } }
        : null;

  const locked = byLock(wrong?.code),
    // Its line says why the unlock can't be asked for, so that isn't said a second time.
    lineSays = !!before.refused && order.do === 'ask to unlock' && !!lock && lock.is !== 'open',
    line = <LockLine go={go} asking={order.do === 'ask to unlock'} />;
  if (done)
    return done.once.length ? (
      <Once of={done.once} words={done.words} kept={() => setDone({ ...done, once: [] })} />
    ) : (
      <div className="y-form">
        <p className={`y-done${done.sure ? '' : ' unsure'}`} role="status">
          <Mark of={done.sure ? 'check' : 'what'} />
          <span>{done.words}</span>
        </p>
        {leaves && done.sure && door ? (
          <Press press={() => location.assign(door)}>{leaves === 'sign in' ? 'Sign in again' : say('Good')}</Press>
        ) : (
          <>
            {deed.next && done.sure ? <Press press={() => go(deed.next!.to)}>{deed.next.words}</Press> : null}
            <Press quiet={!!deed.next && done.sure} press={back}>
              {say(deed.next && done.sure ? 'Not now' : 'Good')}
            </Press>
          </>
        )}
      </div>
    );
  return (
    <form
      ref={box}
      className="y-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ask && !deed.asks && !deed.grave) send();
      }}
    >
      {before.warns ? (
        <div className="y-warns">
          <Mark of="alarm" />
          <p>{before.warns.words}</p>
          {before.warns.first ? (
            <Press quiet small press={() => go(passkeyBefore(order))}>
              Add a passkey first
            </Press>
          ) : null}
        </div>
      ) : null}
      {deed.lead ? <p className="y-lead">{deed.lead}</p> : null}
      {before.takes.length ? (
        <ul className={`y-takes${deed.grave ? ' grave' : ''}`}>
          {before.takes.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      ) : null}
      {order.do === 'freeze' || order.do === 'someone got in' ? (
        <CantStop all={!(order.do === 'freeze' && order.why === 'a break')} />
      ) : null}
      {order.do === 'unfreeze' && phone ? <BeforeOpening /> : null}
      {lineSays ? line : before.refused ? <p className="y-wrong">{before.refused}</p> : null}
      {ask ? (
        <Prove
          key={ask.id}
          ask={ask}
          deed={deed}
          phone={phone}
          busy={busy}
          wrong={wrong}
          give={(proof) => run(p.prove(ask, proof))}
          more={() => run(p.again(ask))}
        />
      ) : (
        <>
          {(deed.fields ?? []).map((f) => (
            <Typed key={f.id} f={f} wrong={wrong?.field === f.id} />
          ))}
          {order.do === 'set idle sign-out' ? <After p={p} on={after} set={setAfter} /> : null}
          {wrong ? <Wrongly of={wrong} /> : null}
          {locked && !lineSays ? line : null}
          {before.refused || locked ? null : wrong?.code === NEW_FIRST ? (
            <Press press={() => go({ do: 'renew password' })}>Change password</Press>
          ) : lacks ? (
            <Press press={() => go(lacks.to)}>{lacks.words}</Press>
          ) : deed.asks ? (
            wrong ? (
              <Press press={send}>Try again</Press>
            ) : (
              <p className="y-say">One moment…</p>
            )
          ) : deed.grave ? (
            <Hold red off={busy} go={send} thumb={phone}>
              {busy ? 'One moment…' : deed.go}
            </Hold>
          ) : (
            <Press off={busy} press={send}>
              {busy ? say('One moment…') : deed.go}
            </Press>
          )}
        </>
      )}
      {behind ? (
        <Press quiet press={() => go(behind)}>
          Back to the freeze
        </Press>
      ) : null}
    </form>
  );
}
const Wrongly = ({ of }: { of: NonNullable<Wrong> }): JSX.Element => (
  <p className="y-wrong" role="alert">
    {of.words}
  </p>
);

/** One thing that is typed. A password can be looked at while it is typed, and is never kept anywhere else. */
function Typed({ f, wrong }: { f: Field; wrong: boolean }): JSX.Element {
  const [seen, see] = useState(false),
    secret = f.kind === 'password now' || f.kind === 'password new';
  if (f.kind === 'long')
    return (
      <label className={`y-field long${wrong ? ' wrong' : ''}`}>
        <span>{f.label}</span>
        <textarea name={f.id} rows={5} maxLength={2000} />
      </label>
    );
  return (
    <label className={`y-field${wrong ? ' wrong' : ''}`}>
      <span>{f.label}</span>
      <input
        name={f.id}
        type={secret && !seen ? 'password' : 'text'}
        defaultValue={f.first ?? ''}
        placeholder={f.hint}
        autoComplete={f.kind === 'password now' ? 'current-password' : f.kind === 'password new' ? 'new-password' : 'off'}
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={wrong || undefined}
      />
      {secret ? (
        <button type="button" className="y-look" aria-pressed={seen} onClick={() => see(!seen)}>
          {seen ? 'Hide' : 'Show'}
        </button>
      ) : null}
    </label>
  );
}

const DAY = 86_400,
  AFTER: readonly (readonly [string, number])[] = [
    ['15 minutes', 900],
    ['1 hour', 3600],
    ['1 day', DAY],
    ['7 days', 7 * DAY],
    ['30 days', 30 * DAY],
  ];
function After({ p, on, set }: { p: PersonHere; on: string; set(v: string): void }): JSX.Element {
  const idle = useKnown(p.security)?.idle,
    [touched, touch] = useState(false),
    now = touched ? on : idle?.seconds ? String(idle.seconds) : '';
  useOn([idle?.seconds], () => {
    if (!touched) set(idle?.seconds ? String(idle.seconds) : '');
  });
  return (
    <div className="y-after" role="radiogroup" aria-label="Signed out after">
      {[
        ['Never', ''] as const,
        ...AFTER.filter(([, s]) => !idle || (s >= idle.range.from && s <= idle.range.to)).map(([w, s]) => [w, String(s)] as const),
      ].map(([w, v]) => (
        <button
          key={w}
          type="button"
          className="press quiet small"
          role="radio"
          aria-checked={now === v}
          onClick={() => {
            touch(true);
            set(v);
          }}
        >
          {w}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the proof

const WITH: Readonly<Record<Proof, string>> = {
  passkey: 'my passkey',
  authenticator: 'my authenticator',
  'recovery code': 'a recovery code',
  password: 'my password',
  'new authenticator': 'the new authenticator',
  'new password': 'another password',
  'mailed code': 'an email code',
  'texted code': 'a code by text',
  wallet: 'my wallet',
};
const FIELD: Partial<Record<Proof, Field>> = {
  'mailed code': { id: 'proof', label: 'Email code' },
  password: { id: 'proof', label: 'Your password', kind: 'password now' },
  'new password': { id: 'proof', label: 'A different password', kind: 'password new', hint: '12 characters or more' },
  'recovery code': { id: 'proof', label: 'One of your recovery codes' },
};
function Prove({
  ask,
  deed,
  phone,
  busy,
  wrong,
  give,
  more,
}: {
  ask: Ask;
  deed: Deed;
  phone: boolean;
  busy: boolean;
  wrong: Wrong;
  give(proof: { with: Proof; code?: string; also?: string }): void;
  /** Sends the code once more. */ more(): void;
}): JSX.Element {
  const [how, set] = useState<Proof>(ask.good[0] ?? 'password'),
    box = useRef<HTMLDivElement>(null),
    fresh = how === 'new authenticator',
    typed = how !== 'passkey' && how !== 'wallet';
  const send = (): void => {
    if (busy) return;
    const read = (name: string): string => box.current?.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? '',
      also = ask.also ? read('also') : '';
    give({ with: how, ...(typed ? { code: read('proof') } : {}), ...(also ? { also } : {}) });
  };
  useOn([how], () => {
    if (typed && !(phone && fresh)) box.current?.querySelector('input')?.focus({ preventScroll: true });
  });
  // A code that was refused is of no use any more; the next one is typed in an empty field.
  useOn([wrong], () => {
    if (!wrong || !typed) return;
    const f = box.current?.querySelector<HTMLInputElement>('[name="proof"]');
    if (f) f.value = '';
    f?.focus({ preventScroll: true });
  });
  const words = !typed ? `${deed.grave ? deed.go : 'Confirm'} with ${WITH[how]}` : fresh ? 'Turn it on' : deed.grave ? deed.go : 'Confirm';
  return (
    <div
      className="y-prove"
      ref={box}
      onKeyDown={(e) => {
        // What is held is never sent by a key that is only pressed.
        if (e.target instanceof HTMLInputElement && pressedEnter(e) && !deed.grave) send();
      }}
    >
      {ask.sentTo ? <p className="y-say">We sent a code to {ask.sentTo}.</p> : null}
      {ask.setup ? <Setup of={ask.setup} phone={phone} /> : null}
      {ask.because && !wrong ? <Wrongly of={{ words: ask.because }} /> : null}
      {ask.next && !wrong ? (
        <p className="y-say" role="status">
          {ask.next}
        </p>
      ) : null}
      {typed ? (
        how === 'authenticator' || fresh ? (
          <Digits label={fresh ? 'Current authenticator code' : 'Authenticator code'} wrong={!!wrong} />
        ) : (
          <Typed key={how} f={FIELD[how] ?? { id: 'proof', label: 'The code' }} wrong={!!wrong} />
        )
      ) : null}
      {ask.also ? <Typed f={{ id: 'also', label: 'Code from the old one', hint: 'or a recovery code' }} wrong={false} /> : null}
      {wrong ? <Wrongly of={wrong} /> : null}
      {deed.grave ? (
        <Hold red off={busy} go={send} thumb={phone}>
          {busy ? 'One moment…' : words}
        </Hold>
      ) : (
        <Press off={busy} press={send}>
          {busy ? 'One moment…' : words}
        </Press>
      )}
      {ask.sentTo ? (
        <p className="y-other">
          <span>Nothing came?</span>
          <button type="button" disabled={busy} onClick={more}>
            Send it again
          </button>
        </p>
      ) : null}
      {ask.good.length > 1 ? (
        <p className="y-other">
          <span>Or with</span>
          {ask.good
            .filter((g) => g !== how)
            .map((g) => (
              <button key={g} type="button" onClick={() => set(g)}>
                {WITH[g]}
              </button>
            ))}
        </p>
      ) : null}
    </div>
  );
}
const Digits = ({ label, wrong }: { label: string; wrong: boolean }): JSX.Element => (
  <label className={`y-field digits${wrong ? ' wrong' : ''}`}>
    <span>{label}</span>
    <input
      name="proof"
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={7}
      placeholder="000000"
      spellCheck={false}
      aria-invalid={wrong || undefined}
    />
  </label>
);

/** The square to scan, and the key to type where there is no camera. Both are gone once it is on. */
function Setup({ of, phone }: { of: Secret; phone: boolean }): JSX.Element | null {
  const [said, say] = useState(''),
    [uri = '', key = ''] = of.show() ?? [],
    code = useMemo(() => (uri ? squareCode(uri) : null), [uri]);
  if (!uri) return null;
  const n = code?.length ?? 0;
  return (
    <div className="y-setup">
      {code ? (
        <svg
          viewBox={`-3 -3 ${n + 6} ${n + 6}`}
          shapeRendering="crispEdges"
          role="img"
          aria-label="QR code to scan with your authenticator"
        >
          <path d={code.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')} />
        </svg>
      ) : null}
      <div>
        <p>
          {phone ? 'Open it in your authenticator, or type the key there.' : 'Scan it with your authenticator, or type this key there.'}
        </p>
        <code>{(key.match(/.{1,4}/g) ?? []).join(' ')}</code>
        <span className="y-row-acts">
          {phone ? (
            <a className="press quiet small" href={uri}>
              Open the app
            </a>
          ) : null}
          <button
            type="button"
            className="press quiet small"
            onClick={() =>
              void navigator.clipboard.writeText(key).then(
                () => say('Copied'),
                () => say('Copy it by hand'),
              )
            }
          >
            {said || 'Copy the key'}
          </button>
        </span>
      </div>
    </div>
  );
}

/** What is shown one time. It goes only when they say that they kept it. */
function Once({ of, words, kept }: { of: readonly Secret[]; words: string; kept(): void }): JSX.Element {
  const [said, say] = useState(''),
    all = of.flatMap((s) => s.show() ?? []),
    save = (): void => {
      const url = URL.createObjectURL(new Blob([`${of[0]!.name}\n\n${all.join('\n')}\n`], { type: 'text/plain' })),
        a = document.createElement('a');
      a.href = url;
      a.download = 'recovery-codes.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      say('Saved');
    };
  const gone = (): void => {
    for (const s of of) s.forget();
    kept();
  };
  // A key belongs in the program that asked for it, so it isn't offered as a file that stays among the downloads.
  if (of[0]!.name === 'API key')
    return (
      <div className="y-form">
        <p className="y-lead" role="status">
          {words}
        </p>
        <code className="y-key">{all[0]}</code>
        <span className="y-row-acts">
          <button
            type="button"
            className="press quiet small"
            onClick={() => void of[0]!.copy().then((ok) => say(ok ? 'Copied' : 'Copy it by hand'))}
          >
            Copy the key
          </button>
          <small role="status">{said}</small>
        </span>
        <p className="y-say">Shown only once. Whoever has it can read your account, so give it to that program only.</p>
        <Press press={gone}>I kept it</Press>
      </div>
    );
  return (
    <div className="y-form">
      <p className="y-lead" role="status">
        {words} Keep these codes. If you lose your phone, one of them signs you in.
      </p>
      <ol className="y-codes">
        {all.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <span className="y-row-acts">
        <button
          type="button"
          className="press quiet small"
          onClick={() => void of[0]!.copy().then((ok) => say(ok ? 'Copied' : 'Copy them by hand'))}
        >
          Copy them
        </button>
        <button type="button" className="press quiet small" onClick={save}>
          Save as a file
        </button>
        <small role="status">{said}</small>
      </span>
      <p className="y-say">Shown only once. Each code works once.</p>
      <Press press={gone}>I kept them</Press>
    </div>
  );
}
