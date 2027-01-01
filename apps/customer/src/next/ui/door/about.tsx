/** A new person: what we have to know before the first order, on one card. What is wrong is said by the engine, and the field it is about takes the hand. */
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Door } from '../../plug/person.ts';
import { Head, Main, Refusal, Secret, submit, useOrder, type Enter } from './parts.tsx';
import { typed } from './typed.ts';

type At = Extract<Door, { at: 'about you' }>;
/**
 * "24121990" reads "24 12 1990" while it is typed, and "5 3 1994" reads "05 03 1994": no day begins with a 5, and a space, dot,
 * slash or dash ends one. Whatever begins with the year, as a browser fills it in, stays as it is.
 */
const dated = (typed: string): string => {
  if (/[^\d\s./-]|^\d{4}[./-]/.test(typed)) return typed;
  let rest = typed.replace(/[./-]/g, ' ');
  const next = (most: number): string => {
    const [all, one = '', two = ''] = /^\s*(\d?)(\d?)/.exec(rest)!;
    const alone = one > '0' && (Number(one) > most || (!two && /^\s/.test(rest.slice(all.length))));
    rest = rest.slice(all.length - (alone ? two.length : 0));
    return alone ? `0${one} ` : one + two;
  };
  const [day, month, year] = [next(3), next(1), rest.replace(/\s/g, '').slice(0, 4)];
  return [day, month, year].reduce((all, part) => (all && part && !all.endsWith(' ') ? `${all} ${part}` : all + part));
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
  const was = typed.about?.email === at.email ? typed.about : null;
  const [legalName, setName] = useState(was?.legalName ?? ''),
    [born, setBorn] = useState(was?.born ?? ''),
    [nationality, setNationality] = useState(was?.nationality ?? ''),
    [country, setCountry] = useState(was?.country ?? at.here ?? ''),
    [province, setProvince] = useState(was?.province ?? ''),
    [usPerson, setUs] = useState<boolean | null>(was?.usPerson ?? null),
    [password, setPassword] = useState(''),
    { no, waits, give, clear } = useOrder(enter),
    busy = waits !== null,
    form = useRef<HTMLFormElement>(null),
    provinces = at.countries.find((one) => one.code === country)?.provinces;
  useEffect(() => {
    typed.about = { email: at.email, legalName, born, nationality, country, province, usPerson };
  }, [at.email, legalName, born, nationality, country, province, usPerson]);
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
      className="dr-about dr-tall"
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
      <Head title="About you">We check your name and country before your first trade. No ID upload or selfie required.</Head>
      <Field label="Full legal name" wrong={wrong('legal name')}>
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
        <Field label="Birth date · DDMMYYYY" wrong={wrong('born')}>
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
          label="Country of residence"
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
      {/* Whose password it is. Without it an iPhone saves the password under no name, and can't fill it in at the next sign-in. */}
      <input name="username" autoComplete="username" value={at.email} readOnly hidden />
      {/* Whose password it is. Without it an iPhone keeps the password under no name, and asks for one in a window over the next page. */}
      <input
        className="dr-whose"
        type="email"
        name="username"
        autoComplete="username"
        value={at.email}
        readOnly
        tabIndex={-1}
        aria-hidden
      />
      <Secret
        label="Choose a password"
        value={password}
        set={type(setPassword)}
        wrong={wrong('password')}
        busy={busy}
        rule="dr-rule"
        fresh
      />
      {no ? (
        <Refusal no={no} />
      ) : (
        <p className="dr-no dr-rule" id="dr-rule">
          {at.password}
        </p>
      )}
      <Main busy={busy}>{busy ? 'Creating account…' : 'Create account'}</Main>
      <footer>
        <span className="dr-who">{at.invite ? at.invite.words : at.email}</span>
        <button type="button" className="dr-text" onClick={() => void enter({ do: 'step back' })}>
          Change email
        </button>
      </footer>
    </form>
  );
}
