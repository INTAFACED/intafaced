/** A new person: what we have to know before the first order, on one card. What is wrong is said by the engine, and the field it is about takes the hand. */
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Door } from '../../plug/person.ts';
import { Head, Main, Refusal, submit, useOrder, type Enter } from './parts.tsx';

type At = Extract<Door, { at: 'about you' }>;
/** "24121990" reads "24 12 1990" while it is typed. A date somebody writes in another way stays as it is. */
const dated = (typed: string): string => {
  const n = typed.replace(/\s/g, '');
  return /^\d*$/.test(n) ? [n.slice(0, 2), n.slice(2, 4), n.slice(4, 8)].filter(Boolean).join(' ') : typed;
};

function Field({ label, wrong, children }: { label: string; wrong: boolean; children(id: string): ReactNode }): JSX.Element {
  const id = useId();
  return (
    <div className={`field dr-field${wrong ? ' wrong' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}
function Choose({
  label,
  name,
  auto,
  value,
  set,
  of,
  wrong,
}: {
  label: string;
  name: string;
  auto?: string;
  value: string;
  set(v: string): void;
  of: readonly { code: string; name: string }[];
  wrong: boolean;
}): JSX.Element {
  return (
    <Field label={label} wrong={wrong}>
      {(id) => (
        <>
          <select
            id={id}
            name={name}
            autoComplete={auto}
            required
            value={value}
            onChange={(e) => set(e.currentTarget.value)}
            aria-invalid={wrong}
          >
            <option value="" disabled hidden />
            {of.map((one) => (
              <option key={one.code} value={one.code}>
                {one.name}
              </option>
            ))}
          </select>
          <svg viewBox="0 0 18 18" aria-hidden>
            <path d="M5.500 7.300 9 10.800l3.500-3.500" />
          </svg>
        </>
      )}
    </Field>
  );
}

export function About({ at, enter }: { at: At; enter: Enter }): JSX.Element {
  const [legalName, setName] = useState(''),
    [born, setBorn] = useState(''),
    [nationality, setNationality] = useState(''),
    [country, setCountry] = useState(at.here ?? ''),
    [province, setProvince] = useState(''),
    [usPerson, setUs] = useState<boolean | null>(null),
    [password, setPassword] = useState(''),
    [shown, show] = useState(false),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null,
    form = useRef<HTMLFormElement>(null),
    provinces = at.countries.find((one) => one.code === country)?.provinces;
  const wrong = (field: string): boolean => no?.field === field;
  const type =
    <T,>(set: (v: T) => void) =>
    (v: T): void => {
      clear();
      set(v);
    };
  // The hand goes to what is wrong: on a phone it can stand above what is seen.
  useEffect(() => {
    if (no?.field) form.current?.querySelector<HTMLElement>(`[name="${no.field}"]`)?.focus();
  }, [no]);
  return (
    <form
      ref={form}
      className="dr-about"
      noValidate
      onSubmit={submit(() => {
        if (!busy)
          void give({
            do: 'tell about you',
            legalName,
            born,
            country,
            nationality,
            usPerson,
            password,
            ...(provinces && province ? { province } : {}),
          });
      })}
    >
      <Head title="About you">We check every trader’s name and country before the first order. No document, no selfie.</Head>
      <Field label="Full name, as on your papers" wrong={wrong('legal name')}>
        {(id) => (
          <input
            id={id}
            name="legal name"
            placeholder=" "
            autoComplete="name"
            maxLength={200}
            readOnly={busy}
            autoFocus={matchMedia('(pointer: fine)').matches}
            value={legalName}
            onChange={(e) => type(setName)(e.currentTarget.value)}
          />
        )}
      </Field>
      <div className="dr-two">
        <Field label="Born: day month year" wrong={wrong('born')}>
          {(id) => (
            <input
              id={id}
              name="born"
              placeholder=" "
              autoComplete="bday"
              inputMode="numeric"
              maxLength={10}
              readOnly={busy}
              value={born}
              onChange={({ currentTarget: { value, selectionStart } }) =>
                type(setBorn)(selectionStart === value.length ? dated(value) : value)
              }
            />
          )}
        </Field>
        <Choose
          label="Nationality"
          name="nationality"
          value={nationality}
          set={type(setNationality)}
          of={at.countries}
          wrong={wrong('nationality')}
        />
      </div>
      <div className={provinces ? 'dr-two' : ''}>
        <Choose
          label="Country you live in"
          name="country"
          auto="country"
          value={country}
          set={(next) => {
            type(setCountry)(next);
            setProvince('');
          }}
          of={at.countries}
          wrong={wrong('country')}
        />
        {provinces ? (
          <Choose label="Province" name="province" value={province} set={type(setProvince)} of={provinces} wrong={wrong('province')} />
        ) : null}
      </div>
      <div className={`dr-pick${wrong('us person') ? ' wrong' : ''}`} role="radiogroup" aria-labelledby="dr-us">
        <span id="dr-us">US citizen, green card holder or US resident?</span>
        {([false, true] as const).map((yes) => (
          <label key={String(yes)}>
            <input type="radio" name="us person" disabled={busy} checked={usPerson === yes} onChange={() => type(setUs)(yes)} />
            <span>{yes ? 'Yes' : 'No'}</span>
          </label>
        ))}
      </div>
      <div className={`field dr-field${wrong('password') ? ' wrong' : ''}`}>
        <label htmlFor="dr-new-password">Choose a password</label>
        <input
          id="dr-new-password"
          name="password"
          placeholder=" "
          type={shown ? 'text' : 'password'}
          autoComplete="new-password"
          maxLength={200}
          readOnly={busy}
          value={password}
          onChange={(e) => type(setPassword)(e.currentTarget.value)}
          aria-describedby="dr-rule"
        />
        <button type="button" aria-label={shown ? 'Hide the password' : 'Show the password'} onClick={() => show(!shown)}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {no ? (
        <Refusal no={no} />
      ) : (
        <p className="dr-no dr-rule" id="dr-rule">
          {at.password}
        </p>
      )}
      <Main busy={busy}>{busy ? 'Opening your account…' : 'Open my account'}</Main>
      <footer>
        <span className="dr-who">{at.invite ? at.invite.words : at.email}</span>
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Another address
        </button>
      </footer>
    </form>
  );
}
