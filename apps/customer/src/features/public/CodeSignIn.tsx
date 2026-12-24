import { useId, useRef, useState, type FormEvent } from 'react';
import { useMounted, useTimeout } from '../../shared/outside';
import { Key, TextField } from '@intafaced/ui/app';
import type { ApiResult, DeviceAuthorisation, SecondStep } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { singleFlight } from '../../shared/password';
import { signAssertion, useSession } from '../session';
import { navigate } from '../../app/location';
import { openWayIn } from '../../app/way-in';
import { publicAuthContext } from './auth-context';
import { carry } from './after-sign-in';
import { validAuthSession } from './sign-in-answer';
import { secondsLeft } from './sign-up';
import { codeSignInCode } from './code-sign-in';
import { mfaResetCopy } from './mfa-reset-copy';
import { codeSignInCopy } from './code-sign-in-copy';
import { DeviceApproval } from './DeviceApproval';
import { RecoveryCodeUsed } from './RecoveryCodeUsed';
import { WayInLede, WayInRefusal } from './way-in/WayInFrame';
import {
  IDENTITY_AUTH_LOGIN_CODE_REQUEST,
  IDENTITY_AUTH_LOGIN_WITH_CODE,
  IDENTITY_AUTH_LOGIN_CODE_RESEND,
  IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY,
} from '@intafaced/contracts/identity-auth-procedures';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Pending = { flowId: string; name: string; resendAt: number };
type SecondStepAsked = { totp: boolean; passkey: SecondStep['passkey'] };

export function CodeSignIn({ onLostAuthenticator }: { onLostAuthenticator: (name: string) => void }) {
  const { t } = codeSignInCopy.useCopy();
  const reset = mfaResetCopy.useCopy();
  const { api, commit, restoring } = useSession();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [step, setStep] = useState<SecondStepAsked | null>(null);
  const [passkeyStopped, setPasskeyStopped] = useState(false);
  const [resent, setResent] = useState(false);
  const [waitingDevice, setWaitingDevice] = useState<DeviceAuthorisation | null>(null);
  const [codesLeft, setCodesLeft] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const flight = useRef(singleFlight()).current;
  const mounted = useMounted();
  const problemId = useId();

  useTimeout(() => setNow(Date.now()), pending && secondsLeft(pending.resendAt, now) !== 0 ? 1000 : null, now);

  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.busy || restoring) return;
    const name = String(new FormData(event.currentTarget).get('codeIdentifier') ?? '').trim();
    if (!name) return;
    await flight.run(async () => {
      setBusy(true);
      setRefusal(null);
      const answer = await api.call(IDENTITY_AUTH_LOGIN_CODE_REQUEST, { identifier: name });
      if (!mounted.current) return;
      setBusy(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setResent(false);
      setStep(null);
      setNow(Date.now());
      setPending({ flowId: answer.data.flowId, name, resendAt: Date.now() + answer.data.resendAfterSeconds * 1000 });
    });
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || flight.busy) return;
    const form = event.currentTarget;
    const read = (name: string) => {
      const input = form.elements.namedItem(name);
      return input instanceof HTMLInputElement ? input.value.trim() : '';
    };
    const code = read('loginCode');
    const totpCode = read('loginTotp');
    if (!code) {
      setRefusal({ ok: false, reason: 'error', message: t('codeMissing'), code: 'codeMissing' });
      return;
    }
    await flight.run(async () => {
      setBusy(true);
      setRefusal(null);
      const answer = await api.call(IDENTITY_AUTH_LOGIN_WITH_CODE, { flowId: pending.flowId, code, ...(totpCode ? { totpCode } : {}) });
      if (!mounted.current) return;
      setBusy(false);
      if (!answer.ok) {
        if (answer.code === 'auth.mfa_required') {
          setStep({ totp: answer.secondStep?.totp ?? true, passkey: answer.secondStep?.passkey ?? null });
          setPasskeyStopped(false);
        } else form.querySelectorAll('input').forEach((input) => (input.value = ''));
        if (answer.code === 'auth.device_authorisation_required' && answer.deviceAuthorisation) {
          setWaitingDevice(answer.deviceAuthorisation);
          return;
        }
        setRefusal(answer);
        return;
      }
      if ('next' in answer.data) {
        const { destination, hasReturn, invite } = publicAuthContext(location.pathname, location.search);
        const { flowId, ticket } = answer.data;
        const returnTo = invite && !hasReturn ? undefined : destination;
        openWayIn({ step: 'about', signUp: { email: pending.name, flowId, ticket }, returnTo, invite });
        return;
      }
      if (!validAuthSession(answer.data)) {
        setRefusal({ ok: false, reason: 'uncertain', message: t('auth.code_invalid') });
        return;
      }
      const { recoveryCodesLeft, ...session } = answer.data;
      commit(session);
      if (recoveryCodesLeft === undefined) afterSignIn();
      else sayCodesLeft(session.userId, recoveryCodesLeft);
    });
  }

  async function passkeyStep() {
    const options = step?.passkey;
    if (!pending || !options || flight.busy) return;
    await flight.run(async () => {
      setBusy(true);
      setRefusal(null);
      setPasskeyStopped(false);
      const assertion = await signAssertion(options);
      if (!mounted.current) return;
      if (!assertion.ok) {
        setBusy(false);
        setPasskeyStopped(true);
        return;
      }
      const answer = await api.call(IDENTITY_AUTH_LOGIN_SECOND_STEP_PASSKEY, { credential: assertion.data });
      if (!mounted.current) return;
      setBusy(false);
      setStep((current) => current && { ...current, passkey: null });
      if (!answer.ok) {
        if (answer.code === 'auth.device_authorisation_required' && answer.deviceAuthorisation) {
          setWaitingDevice(answer.deviceAuthorisation);
          return;
        }
        setRefusal(answer);
        return;
      }
      if (!validAuthSession(answer.data)) {
        setRefusal({ ok: false, reason: 'uncertain', message: t('auth.code_invalid') });
        return;
      }
      commit(answer.data);
      afterSignIn();
    });
  }

  function next() {
    return publicAuthContext(location.pathname, location.search).destination;
  }
  function afterSignIn() {
    navigate(next(), true);
  }
  function sayCodesLeft(userId: string, left: number) {
    carry(userId, { url: location.href, next: next(), left });
    setCodesLeft(left);
  }

  async function resend() {
    if (!pending || flight.busy) return;
    await flight.run(async () => {
      setBusy(true);
      setRefusal(null);
      const answer = await api.call(IDENTITY_AUTH_LOGIN_CODE_RESEND, { flowId: pending.flowId });
      if (!mounted.current) return;
      setBusy(false);
      if (!answer.ok) {
        setRefusal(answer);
        return;
      }
      setResent(true);
      setNow(Date.now());
      setPending({ ...pending, resendAt: Date.now() + answer.data.resendAfterSeconds * 1000 });
    });
  }

  const wait = pending ? secondsLeft(pending.resendAt, now) : 0;
  const code = refusal ? codeSignInCode(refusal) : undefined;
  const problem =
    refusal?.code === 'codeMissing'
      ? t('codeMissing')
      : code === 'auth.too_many_attempts'
        ? t(code, { minutes: Math.max(1, Math.ceil((refusal?.retryAfterSeconds ?? 60) / 60)) })
        : code === 'identity.resend_too_soon' && wait > 0
          ? t('resendIn', { seconds: wait })
          : code === 'auth.account_frozen' && refusal?.accountState === 'closed'
            ? t('closed')
            : code === 'auth.mfa_required' && step?.passkey
              ? t(step.totp ? 'needCodeOrPasskey' : 'needPasskey')
              : code
                ? t(code)
                : null;

  if (codesLeft !== null) {
    return <RecoveryCodeUsed heading="h2" left={codesLeft} onContinue={afterSignIn} onSecurity={() => navigate('/uc/safe', true)} />;
  }
  if (waitingDevice) {
    return (
      <DeviceApproval
        waiting={waitingDevice}
        onSignedIn={({ userId }) => {
          if (waitingDevice.recoveryCodesLeft === undefined) afterSignIn();
          else sayCodesLeft(userId, waitingDevice.recoveryCodesLeft);
        }}
        onCancel={() => {
          setWaitingDevice(null);
          setPending(null);
        }}
      />
    );
  }
  return (
    <section className="auth-focus__section" aria-labelledby={`${problemId}-title`}>
      <div role="heading" aria-level={2} id={`${problemId}-title`} className="app-head auth-focus__subhead">
        {pending ? t('checkEmail') : t('title')}
      </div>
      {pending ? (
        <form method="post" className="app-wi__form" onSubmit={confirm}>
          <WayInLede role="status">{t('checkEmailBody', { name: pending.name })}</WayInLede>
          {resent && <p className="app-label app-t2">{t('resent')}</p>}
          <TextField
            label={t('code')}
            formName="loginCode"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            required
            disabled={busy}
            aria-describedby={problem ? problemId : undefined}
          />
          {step?.totp && (
            <TextField
              label={t('totp')}
              formName="loginTotp"
              autoComplete="off"
              hint={t('totpHint')}
              maxLength={64}
              required
              disabled={busy}
            />
          )}
          <div className="auth-focus__actions">
            <Key variant="grey" type="submit" disabled={busy}>
              {busy ? t('checking') : t('signIn')}
            </Key>
            <Key variant="line" disabled={busy || wait > 0} onClick={() => void resend()}>
              {t('resend')}
            </Key>
            <Key
              variant="quiet"
              disabled={busy}
              onClick={() => {
                setPending(null);
                setRefusal(null);
                setStep(null);
                setPasskeyStopped(false);
              }}
            >
              {t('differentName')}
            </Key>
            {step?.passkey && (
              <Key variant="line" disabled={busy} onClick={() => void passkeyStep()}>
                {t('usePasskey')}
              </Key>
            )}
            {step?.totp && (
              <Key variant="quiet" disabled={busy} lang={reset.languageFor('lost')} onClick={() => onLostAuthenticator(pending.name)}>
                {reset.t('lost')}
              </Key>
            )}
          </div>
          {step?.passkey && passkeyStopped && (
            <p className="app-label app-t2" role="status">
              {t('passkeyStopped')}
            </p>
          )}
          {wait > 0 && <small className="app-label app-t2">{t('resendIn', { seconds: wait })}</small>}
        </form>
      ) : (
        <form method="post" className="app-wi__form" onSubmit={request}>
          <WayInLede>{t('intro')}</WayInLede>
          <TextField label={t('identifier')} formName="codeIdentifier" autoComplete="username" maxLength={320} required disabled={busy} />
          <div className="auth-focus__actions">
            <Key variant="grey" type="submit" disabled={busy || restoring}>
              {busy ? t('sending') : t('send')}
            </Key>
          </div>
        </form>
      )}
      {problem ? (
        <WayInRefusal id={problemId}>
          <p>{problem}</p>
          {code === 'auth.account_frozen' && (
            <a className="app-link" href="/help">
              {t('stateHelp')}
            </a>
          )}
          {refusal?.code && refusal.code !== 'codeMissing' && <RefusalReference code={refusal.code} />}
        </WayInRefusal>
      ) : (
        refusal && (
          <div id={problemId}>
            <FailureNote result={refusal} />
          </div>
        )
      )}
    </section>
  );
}
