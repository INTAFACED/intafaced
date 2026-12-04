import { useId, useRef, useState, type FormEvent } from 'react';
import { useMounted, useTimeout } from '../../shared/outside';
import { Button, Field } from '@intafaced/ui/lit';
import type { ApiResult, DeviceAuthorisation } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { singleFlight } from '../../shared/password';
import { useSession } from '../session';
import { navigate } from '../../app/location';
import { openWayIn } from '../../app/way-in';
import { publicAuthContext } from './auth-context';
import { validAuthSession } from './public-auth-guards';
import { secondsLeft } from './sign-up';
import { codeSignInCode } from './code-sign-in';
import { mfaResetCopy } from './mfa-reset-copy';
import { codeSignInCopy } from './code-sign-in-copy';
import { DeviceApproval } from './DeviceApproval';
import { RecoveryCodeUsed } from './RecoveryCodeUsed';
import {
  IDENTITY_AUTH_LOGIN_CODE_REQUEST,
  IDENTITY_AUTH_LOGIN_WITH_CODE,
  IDENTITY_AUTH_LOGIN_CODE_RESEND,
} from '@intafaced/contracts/identity-auth-procedures';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Pending = { flowId: string; name: string; resendAt: number };

/**
 * Sign-in by a mailed code on /login (I-signin-sessions-19, -20). Step 1 sends the email or handle; the service answers
 * the same for every name and mails a code only to an account that exists. Step 2 takes the code, and the authenticator
 * code too when the account asks for its second step. The codes are read from the form when it is sent and never kept
 * in state, storage or logs.
 */
export function CodeSignIn({ onLostAuthenticator }: { onLostAuthenticator: (name: string) => void }) {
  const { t } = codeSignInCopy.useCopy();
  const reset = mfaResetCopy.useCopy();
  const { api, commit, restoring } = useSession();
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [needsTotp, setNeedsTotp] = useState(false);
  const [resent, setResent] = useState(false);
  const [waitingDevice, setWaitingDevice] = useState<DeviceAuthorisation | null>(null);
  // After a sign-in whose second step spent a recovery code: how many are left (I-signin-sessions-12).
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
      setNeedsTotp(false);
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
        // The mailed code stays in the field while only the second step is missing; anything else clears both.
        if (answer.code === 'auth.mfa_required') setNeedsTotp(true);
        else form.querySelectorAll('input').forEach((input) => (input.value = ''));
        // Every factor passed on a browser this account has not trusted yet: the approval step takes over.
        if (answer.code === 'auth.device_authorisation_required' && answer.deviceAuthorisation) {
          setWaitingDevice(answer.deviceAuthorisation);
          return;
        }
        setRefusal(answer);
        return;
      }
      // A new address has no account yet: its details are taken on the way-in sheet.
      if ('next' in answer.data) {
        const { destination, invite } = publicAuthContext(location.pathname, location.search);
        const { flowId, ticket } = answer.data;
        openWayIn({ step: 'about', signUp: { email: pending.name, flowId, ticket }, returnTo: destination, invite });
        return;
      }
      if (!validAuthSession(answer.data)) {
        setRefusal({ ok: false, reason: 'uncertain', message: t('auth.code_invalid') });
        return;
      }
      const { recoveryCodesLeft, ...session } = answer.data;
      commit(session);
      if (recoveryCodesLeft === undefined) afterSignIn();
      else setCodesLeft(recoveryCodesLeft);
    });
  }

  /** Signing in from an invitation goes back to it, as the password form does. */
  function afterSignIn() {
    const context = publicAuthContext(location.pathname, location.search);
    navigate(context.invite ? `/invite?token=${encodeURIComponent(context.invite)}` : context.destination, true);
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
        onSignedIn={() => {
          if (waitingDevice.recoveryCodesLeft === undefined) afterSignIn();
          else setCodesLeft(waitingDevice.recoveryCodesLeft);
        }}
        onCancel={() => {
          setWaitingDevice(null);
          setPending(null);
        }}
      />
    );
  }
  return (
    <section className="lt-stack" aria-labelledby={`${problemId}-title`}>
      <h2 id={`${problemId}-title`}>{pending ? t('checkEmail') : t('title')}</h2>
      {pending ? (
        <form method="post" className="lt-stack" onSubmit={confirm}>
          <p role="status" className="lt-muted">
            {t('checkEmailBody', { name: pending.name })}
          </p>
          {resent && <p className="lt-muted">{t('resent')}</p>}
          <Field
            label={t('code')}
            name="loginCode"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            required
            disabled={busy}
            aria-describedby={problem ? problemId : undefined}
          />
          {needsTotp && (
            <Field label={t('totp')} name="loginTotp" autoComplete="off" hint={t('totpHint')} maxLength={64} required disabled={busy} />
          )}
          <div className="lt-actions">
            <Button tone="primary" type="submit" disabled={busy}>
              {busy ? t('checking') : t('signIn')}
            </Button>
            <Button tone="secondary" disabled={busy || wait > 0} onClick={() => void resend()}>
              {t('resend')}
            </Button>
            <Button
              tone="quiet"
              disabled={busy}
              onClick={() => {
                setPending(null);
                setRefusal(null);
                setNeedsTotp(false);
              }}
            >
              {t('differentName')}
            </Button>
            {needsTotp && (
              <Button tone="quiet" disabled={busy} lang={reset.languageFor('lost')} onClick={() => onLostAuthenticator(pending.name)}>
                {reset.t('lost')}
              </Button>
            )}
          </div>
          {wait > 0 && <small className="lt-muted">{t('resendIn', { seconds: wait })}</small>}
        </form>
      ) : (
        <form method="post" className="lt-stack" onSubmit={request}>
          <p className="lt-muted">{t('intro')}</p>
          <Field label={t('identifier')} name="codeIdentifier" autoComplete="username" maxLength={320} required disabled={busy} />
          <div className="lt-actions">
            <Button tone="secondary" type="submit" disabled={busy || restoring}>
              {busy ? t('sending') : t('send')}
            </Button>
          </div>
        </form>
      )}
      {problem ? (
        <div id={problemId} className="lt-refusal" role="alert">
          <p className="lt-refusal-body">{problem}</p>
          {code === 'auth.account_frozen' && (
            <a className="lt-link" href="/help">
              {t('stateHelp')}
            </a>
          )}
          {refusal?.code && refusal.code !== 'codeMissing' && (
            <small className="lt-ref" lang="zxx">
              {refusal.code}
            </small>
          )}
        </div>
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
