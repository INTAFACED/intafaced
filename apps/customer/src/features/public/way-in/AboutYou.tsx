import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { ChooseField, ChoiceRow, Fields, Icon, Key, Note, TextField } from '@intafaced/ui/app';
import { IDENTITY_AUTH_SIGN_UP_FINISH, IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING } from '@intafaced/contracts/identity-auth-procedures';
import type { ApiResult } from '../../../shared/api';
import { RefusalReference } from '../../../shared/refusal-reference';
import type { SignUpTicket } from '../../../app/way-in';
import { useFocusStep } from '../../../shared/focus-step';
import { useMounted } from '../../../shared/outside';
import { singleFlight } from '../../../shared/password';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useSession } from '../../session';
import { validAuthSession } from '../public-auth-guards';
import { birthDateIso, countryOptions, signUpCode } from '../sign-up';
import { signUpCopy } from '../sign-up-copy';
import { subdivisionOptions } from '../subdivisions';
import { homeCountry } from './home-country';
import { wayInCopy } from './way-in-copy';
import { RefusalWords, SoFar, WayInFailure, WayInFoot, WayInLede, WayInRefusal } from './WayInFrame';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const GENERAL_BLOCK = 'We cannot open accounts for this country right now.';
function blockReason(refusal: Refusal | null): string | undefined {
  const reason = refusal?.message.trim();
  return reason && reason !== GENERAL_BLOCK ? reason : undefined;
}

export type AboutAnswers = {
  legalName: string;
  dateOfBirth: string;
  country: string;
  subdivision: string;
  nationality: string;
  usPerson: '' | 'no' | 'yes';
};

export function AboutYou({
  signUp,
  invite,
  settled,
  onOpened,
  kept,
  onForward,
}: {
  signUp: SignUpTicket;
  invite: string | undefined;
  settled: readonly { label: string; done: string }[];
  onOpened: (cleared: boolean, answers: AboutAnswers) => void;
  kept?: AboutAnswers | undefined;
  onForward?: () => void;
}) {
  const { t } = wayInCopy.useCopy();
  const words = signUpCopy.useCopy();
  const { api, commit } = useSession();
  const countries = useMemo(() => countryOptions(words.requestedLocale), [words.requestedLocale]);
  const [country, setCountry] = useState(() => kept?.country ?? homeCountry(countries.map((entry) => entry.code)));
  const [subdivision, setSubdivision] = useState(kept?.subdivision ?? '');
  const [nationality, setNationality] = useState(kept?.nationality ?? '');
  const [usPerson, setUsPerson] = useState<'' | 'no' | 'yes'>(kept?.usPerson ?? '');
  const [longEnough, setLongEnough] = useState(kept !== undefined);
  const [sending, setBusy] = useState(false);
  const busy = sending || kept !== undefined;
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const flight = useRef(singleFlight()).current;
  const form = useRef<HTMLFormElement>(null);
  const mounted = useMounted();
  const problemId = useId();
  const provinces = useMemo(() => subdivisionOptions(country), [country]);
  useFocusStep([], () => form.current?.querySelector('input'));
  const screening = useResource(
    (signal) => api.call(IDENTITY_AUTH_SIGN_UP_PASSWORD_SCREENING, undefined, { signal }),
    `sign-up-screening:${keyOf(api)}`,
  ).resource;

  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (kept) return onForward?.();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? '').trim();
    const dateOfBirth = birthDateIso(field('dateOfBirth'));
    if (!dateOfBirth)
      return setRefusal({
        ok: false,
        reason: 'error',
        code: 'identity.date_of_birth_invalid',
        message: words.t('identity.date_of_birth_invalid'),
      });
    const answers: AboutAnswers = {
      legalName: field('legalName'),
      dateOfBirth: field('dateOfBirth'),
      country,
      subdivision,
      nationality,
      usPerson,
    };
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
        dateOfBirth,
        accountType: 'individual',
        ...(invite ? { inviteToken: invite } : {}),
      });
      if (!mounted.current) return;
      setBusy(false);
      const password = form.current?.elements.namedItem('password');
      if (password instanceof HTMLInputElement) password.value = '';
      setLongEnough(false);
      if (!answer.ok) return setRefusal(answer);
      const { accessToken, expiresAt, userId, trading } = answer.data;
      const session = { accessToken, expiresAt, userId };
      if (!validAuthSession(session)) return setRefusal({ ok: false, reason: 'uncertain', message: words.t('identity.signup_code_used') });
      commit(session);
      onOpened(trading.state === 'cleared', answers);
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
    <form ref={form} method="post" className="app-wi__form" onSubmit={(event) => void open(event)} aria-label={t('aboutTitle')}>
      <WayInLede>{t('aboutBody')}</WayInLede>
      <Fields>
        <TextField
          label={t('legalName')}
          formName="legalName"
          autoComplete="name"
          hint={t('legalNameHint')}
          minLength={2}
          maxLength={200}
          required
          defaultValue={kept?.legalName}
          disabled={busy}
        />
        <Fields two>
          <TextField
            label={t('dateOfBirth')}
            formName="dateOfBirth"
            autoComplete="bday"
            inputMode="numeric"
            placeholder={t('dateOfBirthPlaceholder')}
            maxLength={10}
            required
            bad={code === 'identity.date_of_birth_invalid'}
            defaultValue={kept?.dateOfBirth}
            disabled={busy}
          />
          <ChooseField
            chevron
            label={t('nationality')}
            formName="nationality"
            required
            disabled={busy}
            value={nationality}
            onChange={setNationality}
            options={[{ value: '', label: t('nationalityPick'), disabled: true }, ...pick]}
          />
        </Fields>
        <Fields two>
          <ChooseField
            chevron
            label={t('country')}
            formName="country"
            required
            disabled={busy}
            value={country}
            onChange={(next) => {
              setCountry(next);
              setSubdivision('');
            }}
            options={[{ value: '', label: words.t('countryPick'), disabled: true }, ...pick]}
          />
          <ChooseField
            chevron
            key={country}
            label={words.t('subdivision')}
            formName="subdivision"
            disabled={busy || provinces.length === 0}
            value={subdivision}
            onChange={setSubdivision}
            options={
              provinces.length === 0
                ? [{ value: '', label: t('subdivisionNone') }]
                : [{ value: '', label: words.t('subdivisionPick') }, ...provinces.map((p) => ({ value: p.code, label: p.name }))]
            }
          />
        </Fields>
      </Fields>
      <div className="app-box">
        <fieldset className="app-wi__pick" disabled={busy}>
          <legend data-sr-only="">{t('usPerson')}</legend>
          <ChoiceRow name="usPerson" value="no" checked={usPerson === 'no'} onChoose={() => setUsPerson('no')}>
            {t('usPersonNo')}
          </ChoiceRow>
          <ChoiceRow name="usPerson" value="yes" checked={usPerson === 'yes'} sub={t('usPersonHint')} onChoose={() => setUsPerson('yes')}>
            {t('usPersonYes')}
          </ChoiceRow>
        </fieldset>
      </div>
      <TextField
        label={words.t('password')}
        formName="password"
        type="password"
        autoComplete="new-password"
        onInput={(event) => setLongEnough(event.currentTarget.value.length >= 12)}
        hint={
          <>
            {longEnough && <Icon name="check" small />}
            <span>{words.t('passwordRule')}</span>
          </>
        }
        maxLength={200}
        required
        disabled={busy}
      />
      {screening.status === 'ready' && screening.data.breachedList === 'unset' && (
        <div role="status">
          <Note name={words.t('screeningUnset')} />
        </div>
      )}
      {refusal && (
        <div id={problemId}>
          {problem ? (
            <WayInRefusal>
              <RefusalWords text={problem} />
              {refusal.code && <RefusalReference code={refusal.code} />}
            </WayInRefusal>
          ) : (
            <WayInFailure result={refusal} />
          )}
        </div>
      )}
      <SoFar title={t('soFar')} steps={settled} />
      <WayInFoot label={t('cardOf', { n: 3, of: 4 })}>
        <Key variant="lime" type="submit" aria-disabled={sending || undefined} aria-describedby={refusal ? problemId : undefined}>
          {sending ? t('opening') : t('continue')}
        </Key>
      </WayInFoot>
    </form>
  );
}
