import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button, Field, RadioTrack } from '@intafaced/ui/lit';
import { SelectField } from '@intafaced/ui/lit/templates';
import { IDENTITY_AUTH_SIGN_UP_FINISH, IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING } from '@intafaced/contracts/identity-auth-procedures';
import type { ApiResult } from '../../../shared/api';
import type { SignUpTicket } from '../../../app/way-in';
import { FailureNote } from '../../../shared/failure-note';
import { useFocusStep } from '../../../shared/focus-step';
import { useMounted } from '../../../shared/outside';
import { singleFlight } from '../../../shared/password';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useSession } from '../../session';
import { validAuthSession } from '../public-auth-guards';
import { countryOptions, signUpCode, todayIso } from '../sign-up';
import { signUpCopy } from '../sign-up-copy';
import { subdivisionOptions } from '../subdivisions';
import { homeCountry } from './home-country';
import { wayInCopy } from './way-in-copy';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
/** The service's own sentence saying why a region is blocked ("Ontario, Canada is not served at launch."), or none. */
const GENERAL_BLOCK = 'We cannot open accounts for this country right now.';
function blockReason(refusal: Refusal | null): string | undefined {
  const reason = refusal?.message.trim();
  return reason && reason !== GENERAL_BLOCK ? reason : undefined;
}

/**
 * "About you" (J-identity-01 #1, #2 and #9): the one card between a new address's code and its account. The service judges
 * age, country, nationality and the US-person answer, then the password, and only then makes the account and runs the
 * trading checks, so the first session already trades. The password is read from the form when it is sent and never kept.
 * Project-state decision PR #4333: the password stays until intafaced#13239's five places accept a passkey.
 */
export function AboutYou({
  signUp,
  invite,
  onOpened,
}: {
  signUp: SignUpTicket;
  invite: string | undefined;
  /** `cleared`: the trading checks passed, so the wallet comes next. */
  onOpened: (cleared: boolean) => void;
}) {
  const { t } = wayInCopy.useCopy();
  const words = signUpCopy.useCopy();
  const { api, commit } = useSession();
  const countries = useMemo(() => countryOptions(words.requestedLocale), [words.requestedLocale]);
  const [country, setCountry] = useState(() => homeCountry(countries.map((entry) => entry.code)));
  const [subdivision, setSubdivision] = useState('');
  const [nationality, setNationality] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const flight = useRef(singleFlight()).current;
  const form = useRef<HTMLFormElement>(null);
  const mounted = useMounted();
  const problemId = useId();
  const provinces = useMemo(() => subdivisionOptions(country), [country]);
  useFocusStep([], () => form.current?.querySelector('input'));
  // Whether the owner's breached-password list is set: when it is not, the card says so beside the password rule.
  const screening = useResource(
    (signal) => api.call(IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING, undefined, { signal }),
    `sign-up-screening:${keyOf(api)}`,
  ).resource;

  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? '').trim();
    // Left unanswered, the question is sent as no answer at all, and the service refuses it: never read as no.
    const usPerson = field('usPerson');
    await flight.run(async () => {
      setBusy(true);
      setRefusal(null);
      const answer = await api.call(IDENTITY_AUTH_SIGN_UP_FINISH, {
        ...signUp,
        legalName: field('legalName'),
        password: String(data.get('password') ?? ''),
        country,
        ...(subdivision ? { subdivision } : {}),
        ...(nationality ? { nationality } : {}),
        ...(usPerson ? { usPerson: usPerson === 'yes' } : {}),
        dateOfBirth: field('dateOfBirth'),
        accountType: 'individual',
        // Signing up from an invitation link names its referrer when the account is made (CM-referral-01, RF-1).
        ...(invite ? { inviteToken: invite } : {}),
      });
      if (!mounted.current) return;
      setBusy(false);
      const password = form.current?.elements.namedItem('password');
      if (password instanceof HTMLInputElement) password.value = '';
      if (!answer.ok) return setRefusal(answer);
      const { accessToken, expiresAt, userId, trading } = answer.data;
      const session = { accessToken, expiresAt, userId };
      if (!validAuthSession(session)) return setRefusal({ ok: false, reason: 'uncertain', message: words.t('identity.signup_code_used') });
      commit(session);
      onOpened(trading.state === 'cleared');
    });
  }

  const code = refusal ? signUpCode(refusal) : undefined;
  const reason = blockReason(refusal);
  const problem =
    code === 'auth.too_many_attempts'
      ? words.t(code, { minutes: Math.max(1, Math.ceil((refusal?.retryAfterSeconds ?? 60) / 60)) })
      : code === 'identity.region_blocked' && reason
        ? words.t('regionBlockedBecause', { reason })
        : code === 'identity.subdivision_required' && provinces.length === 0
          ? words.t('subdivisionNoField')
          : code
            ? words.t(code)
            : null;

  const pick = countries.map((entry) => ({ value: entry.code, label: entry.name }));
  return (
    <form ref={form} method="post" className="lt-stack" onSubmit={(event) => void open(event)} aria-label={t('aboutTitle')}>
      <p>{t('aboutBody')}</p>
      <Field label={t('legalName')} name="legalName" autoComplete="name" minLength={2} maxLength={200} required disabled={busy} />
      <Field label={t('dateOfBirth')} name="dateOfBirth" type="date" autoComplete="bday" max={todayIso()} required disabled={busy} />
      <SelectField
        label={t('country')}
        name="country"
        required
        disabled={busy}
        value={country}
        onChange={(next) => {
          setCountry(next);
          setSubdivision('');
        }}
        options={[{ value: '', label: words.t('countryPick'), disabled: true }, ...pick]}
      />
      {provinces.length > 0 && (
        <SelectField
          key={country}
          label={words.t('subdivision')}
          name="subdivision"
          disabled={busy}
          value={subdivision}
          onChange={setSubdivision}
          options={[{ value: '', label: words.t('subdivisionPick') }, ...provinces.map((p) => ({ value: p.code, label: p.name }))]}
        />
      )}
      <SelectField
        label={t('nationality')}
        name="nationality"
        required
        disabled={busy}
        value={nationality}
        onChange={setNationality}
        options={[{ value: '', label: t('nationalityPick'), disabled: true }, ...pick]}
      />
      <fieldset className="lt-group lt-stack" disabled={busy}>
        <legend>{t('usPerson')}</legend>
        <small className="lt-muted">{t('usPersonHint')}</small>
        <RadioTrack
          name="usPerson"
          options={[
            { value: 'no', label: t('usPersonNo') },
            { value: 'yes', label: t('usPersonYes') },
          ]}
        />
      </fieldset>
      {/* A password manager saves the password under the address the person proved. */}
      <input type="hidden" name="username" autoComplete="username" value={signUp.email} readOnly />
      <Field
        label={words.t('password')}
        name="password"
        type="password"
        autoComplete="new-password"
        hint={words.t('passwordRule')}
        maxLength={200}
        required
        disabled={busy}
      />
      {screening.status === 'ready' && screening.data.breachedList === 'unset' && (
        <p className="lt-note" role="status">
          {words.t('screeningUnset')}
        </p>
      )}
      <Button tone="primary" size="lg" block type="submit" disabled={busy} aria-describedby={refusal ? problemId : undefined}>
        {busy ? t('opening') : t('continue')}
      </Button>
      {refusal && (
        <div id={problemId}>
          {problem ? (
            <div className="lt-refusal" role="alert">
              <p className="lt-refusal-body">{problem}</p>
              {refusal.code && (
                <small className="lt-ref" lang="zxx">
                  {refusal.code}
                </small>
              )}
            </div>
          ) : (
            <FailureNote result={refusal} />
          )}
        </div>
      )}
    </form>
  );
}
