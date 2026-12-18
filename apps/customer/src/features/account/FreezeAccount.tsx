import { useRef, useState, type FormEvent } from 'react';
import { OwnerPasskey, useSession, type PasskeyAssertion } from '../session';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Failure, Field, Loading, Radio } from './security-parts';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { selfFreezeCopy as copy } from './self-freeze-copy';
import { StepUpInline } from '../money';
import {
  FREEZE_REASONS,
  FREEZE_REFUSAL_KEYS,
  LIFT_REFUSAL_KEYS,
  REASON_KEYS,
  liftRequestId,
  liftWaitWords,
  type FreezeReason,
} from './self-freeze';
import { IDENTITY_AUTH_SELF_FREEZE_STATUS, IDENTITY_AUTH_SELF_FREEZE } from '@intafaced/contracts/identity-auth-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import {
  IDENTITY_SELF_FREEZE_MANAGE_ASK,
  IDENTITY_SELF_FREEZE_MANAGE_LIFT,
} from '@intafaced/contracts/identity-self-freeze-manage-procedures';
import { useMounted, useWhenSet } from '../../shared/outside';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Ask = NonNullable<ProcedureOutput<typeof IDENTITY_SELF_FREEZE_MANAGE_ASK>['ask']>;
type OpenFreeze = { since: string; reason: FreezeReason };

export function FreezeAccount({ lift: liftNow = false, onChanged }: { lift?: boolean; onChanged?: () => void } = {}) {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<FreezeReason>('compromise');
  const [problem, setProblem] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [lifting, setLifting] = useState(false);
  const [liftFailure, setLiftFailure] = useState<Failed | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [signedOutByLift, setSignedOutByLift] = useState(false);
  const [frozenByAnswerOnEndedSession, setFrozenNow] = useState<{
    frozen: boolean;
    reason: FreezeReason | null;
    since: string | null;
  } | null>(null);
  const mounted = useMounted();
  const form = useRef<HTMLFormElement | null>(null);
  const status = useResource(
    (signal) =>
      userId ? api.call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal }) : Promise.resolve({ ok: true as const, data: null }),
    `self-freeze:${userId}`,
  );

  async function freeze(proof: { password: string } | { passkey: PasskeyAssertion }) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const answer = await api.call(IDENTITY_AUTH_SELF_FREEZE, { reason, ...proof });
      if (!mounted.current) return;
      if (!answer.ok) return setFailure(answer);
      setNote(t('frozenNote'));
      setFrozenNow(answer.data);
      onChanged?.();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function lift({ since, reason: frozenFor }: OpenFreeze, stepUpApprovalId: string | null) {
    if (lifting || !userId) return;
    setLifting(true);
    setLiftFailure(null);
    try {
      if (frozenFor === 'compromise' && !stepUpApprovalId) {
        const asked = await api.call(IDENTITY_SELF_FREEZE_MANAGE_ASK, {});
        if (!mounted.current) return;
        if (!asked.ok) return setLiftFailure(asked);
        setAsk(asked.data.ask);
        if (asked.data.ask && asked.data.ask.secondsLeft > 0) return;
      }
      const answer = await api.call(IDENTITY_SELF_FREEZE_MANAGE_LIFT, { clientRequestId: liftRequestId(userId, since), stepUpApprovalId });
      if (!mounted.current) return;
      if (!answer.ok) {
        if (answer.code === 'identity.step_up_required') {
          if (stepUpApprovalId) setLiftFailure(answer);
          return setConfirming(true);
        }
        setConfirming(false);
        setLiftFailure(answer);
        if (!answer.code || !(answer.code in LIFT_REFUSAL_KEYS || answer.code === 'identity.self_freeze_lift_too_soon')) {
          setFrozenNow(null);
          status.reload();
        }
        return;
      }
      setConfirming(false);
      if (frozenFor === 'compromise' && answer.data.changed) return setSignedOutByLift(true);
      setNote(t('liftedNote'));
      setFrozenNow(null);
      status.reload();
      onChanged?.();
    } finally {
      if (mounted.current) setLifting(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('freeze-password') ?? '');
    if (password.length === 0) return setProblem(true);
    setProblem(false);
    form.current?.reset();
    void freeze({ password });
  }

  useWhenSet(
    liftNow &&
      status.resource.status === 'ready' &&
      status.resource.data?.frozen &&
      status.resource.data.since &&
      status.resource.data.reason
      ? status.resource.data.since
      : null,
    (since) => {
      const reason = status.resource.status === 'ready' ? status.resource.data?.reason : null;
      if (reason) void lift({ since, reason }, null);
    },
  );

  if (signedOutByLift)
    return (
      <section data-testid="security__card" aria-label={t('liftTitle')} lang={languageFor('liftTitle')}>
        <h2>{t('liftTitle')}</h2>
        <p role="status">{t('liftedNoteCompromise')}</p>
        <a className="app-link" href="/login">
          {t('liftSignIn')}
        </a>
      </section>
    );
  if (!frozenByAnswerOnEndedSession) {
    if (status.resource.status === 'loading') return <Loading />;
    if (status.resource.status === 'failed') return <Failure result={status.resource.failure} retry={status.reload} />;
    if (!status.resource.data) return null;
  }
  const current = frozenByAnswerOnEndedSession ?? (status.resource.status === 'ready' ? status.resource.data : null);
  if (!current) return null;

  if (current.frozen && current.since && current.reason) {
    const since = current.since;
    const open: OpenFreeze = { since, reason: current.reason };
    return (
      <section data-testid="security__card" aria-label={t('frozenTitle')} lang={languageFor('frozenTitle')}>
        <h2>{t('frozenTitle')}</h2>
        {note && <p role="status">{note}</p>}
        <p>{t('frozenBody', { date: stamp(current.since, timeZone), reason: t(REASON_KEYS[current.reason] as 'reasonPersonal') })}</p>
        <h3>{t('liftTitle')}</h3>
        <p>{t(current.reason === 'compromise' ? 'liftBodyCompromise' : 'liftBody')}</p>
        {ask && <LiftAsked ask={ask} />}
        {liftFailure && <LiftRefusal failure={liftFailure} />}
        {confirming ? (
          <StepUpInline
            request={() => ({
              scope: 'identity.step_up.self_freeze_lift',
              purpose: 'account.selfFreeze.lift',
              target: liftRequestId(userId ?? '', since),
              fields: { clientRequestId: liftRequestId(userId ?? '', since) },
            })}
            words={{
              why: t('liftWhy'),
              code: t('liftCode'),
              codeHint: t('liftCodeHint'),
              codeShort: t('liftCodeShort'),
              noFactor: t('liftNoFactor'),
            }}
            disabled={lifting}
            onApproved={(approval) => void lift(open, approval)}
          />
        ) : (
          <div className="app-safe__acts">
            <Button tone="primary" data-testid="freeze__lift" disabled={lifting} onClick={() => void lift(open, null)}>
              {lifting ? t('working') : t('liftAsk')}
            </Button>
          </div>
        )}
      </section>
    );
  }

  const refusal = failure && failure.code ? FREEZE_REFUSAL_KEYS[failure.code] : undefined;
  return (
    <section data-testid="security__card" aria-label={t('title')} lang={languageFor('title')}>
      <h2>{t('title')}</h2>
      {note && <p role="status">{note}</p>}
      <p>{t('body')}</p>
      <p>{t('consequences')}</p>
      {failure && (refusal ? <p role="alert">{t(refusal as 'refusedPassword')}</p> : <Failure result={failure} />)}
      <form ref={form} method="post" onSubmit={submit} noValidate>
        <fieldset disabled={busy}>
          <legend>{t('reasonLabel')}</legend>
          {FREEZE_REASONS.map((value) => (
            <Radio key={value} name="freeze-reason" value={value} checked={reason === value} onSelect={() => setReason(value)}>
              {t(REASON_KEYS[value] as 'reasonPersonal')}
            </Radio>
          ))}
        </fieldset>
        <Field
          label={t('passwordField')}
          name="freeze-password"
          type="password"
          autoComplete="current-password"
          required
          disabled={busy}
          error={problem ? t('passwordNeeded') : undefined}
          data-security-sensitive="true"
        />
        <div className="app-safe__acts">
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? t('working') : t('freezeAsk')}
          </Button>
          <OwnerPasskey look="app" disabled={busy} onAnswer={(passkey) => void freeze({ passkey })} />
        </div>
      </form>
    </section>
  );
}

function LiftAsked({ ask }: { ask: Ask }) {
  const { t } = copy.useCopy();
  const { timeZone } = usePreferences();
  const date = stamp(ask.availableAt, timeZone);
  return (
    <div role="status" data-testid="freeze__lift-asked">
      <p>{ask.told.emails.length > 0 ? t('liftTold', { contacts: ask.told.emails.join(', '), date }) : t('liftToldNobody', { date })}</p>
      {ask.told.sms && <p>{t('liftNoTexts')}</p>}
      <a className="app-link" href="/findPwd">
        {t('liftSetPassword')}
      </a>
    </div>
  );
}

function LiftRefusal({ failure }: { failure: Failed }) {
  const { t } = copy.useCopy();
  let words: string | null = null;
  if (failure.code === 'identity.self_freeze_lift_too_soon') {
    const wait = failure.retryAfterSeconds ? liftWaitWords(failure.retryAfterSeconds) : null;
    words = wait ? t(wait.key, { n: wait.n }) : t('liftTooSoon');
  } else if (failure.code === 'identity.step_up_required') {
    words = t('liftApprovalRefused');
  } else if (failure.code && LIFT_REFUSAL_KEYS[failure.code]) {
    words = t(LIFT_REFUSAL_KEYS[failure.code] as 'liftWaitUnset');
  }
  if (words === null) return <Failure result={failure} />;
  return (
    <p role="alert" data-testid="freeze__lift-refusal">
      {words}
    </p>
  );
}
