import { useState, type FormEvent } from 'react';
import { useSession } from '../session';
import { fetchMe } from '../../data/identity';
import type { ApiResult } from '../../shared/api';
import { Button, Field } from '@intafaced/ui/lit';
import { Failure } from './kit-parts';
import { verifyEmailCopy } from './verify-email-copy';
import { IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION, IDENTITY_AUTH_CONFIRM_EMAIL_CODE } from '@intafaced/contracts/identity-auth-procedures';
import { callAs } from '../../shared/api';
import { confirmedSchema } from '@intafaced/contracts/customer-account-verifyemail';
import { useMounted } from '../../shared/outside';
import { held, useResource } from '../../shared/resource';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Status = 'unknown' | 'verified' | 'unverified';

/** The refusals this banner words itself; anything else falls back to the shared failure card. */
const WORDED = new Set([
  'auth.email_confirm_rate_limited',
  'auth.email_confirm_resend_too_soon',
  'auth.email_confirm_code_invalid',
  'auth.email_confirm_code_locked',
  'auth.email_confirm_expired',
  'auth.email_confirm_used',
  'auth.email_confirm_unwired',
  'vendor.email',
]);

/**
 * The "verify your email" banner on Account (I-kyc-compliance-18, J-identity-01 #7). It shows only when the service says
 * the address is unproved, sends the mail (`auth.requestEmailConfirmation`) and takes the six-digit code from it
 * (`auth.confirmEmailCode`); the mail's link does the same, and "check again" reads the answer after a link was used.
 * An early resend is refused with the seconds left; with no mail transport the notice names it. A server that does not
 * report confirmation shows nothing rather than a guess.
 */
export function VerifyEmail() {
  const { t } = verifyEmailCopy.useCopy();
  const { api, userId } = useSession();
  const [status, setStatus] = useState<Status>('unknown');
  const [busy, setBusy] = useState<'send' | 'check' | 'code' | null>(null);
  const [sent, setSent] = useState(false);
  const [still, setStill] = useState(false);
  const [unread, setUnread] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [missing, setMissing] = useState(false);
  const mounted = useMounted();

  const read = useResource(
    (signal): Promise<ApiResult<Status | null>> =>
      userId
        ? fetchMe(api, signal).then((me) => ({
            ok: true,
            data:
              me.kind !== 'ok' || me.userId !== userId || me.emailVerified === undefined
                ? null
                : me.emailVerified
                  ? 'verified'
                  : 'unverified',
          }))
        : held(),
    `verify-email:${userId}`,
  );
  const [seenRead, setSeenRead] = useState<typeof read.resource | null>(null);
  if (read.resource.status === 'ready' && read.resource !== seenRead) {
    setSeenRead(read.resource);
    if (read.resource.data) setStatus(read.resource.data);
  }

  function clear() {
    setRefusal(null);
    setStill(false);
    setMissing(false);
  }

  async function send() {
    if (busy) return;
    setBusy('send');
    clear();
    const answer = await api.call(IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION, undefined);
    if (!mounted.current) return;
    setBusy(null);
    if (answer.ok) setSent(true);
    else setRefusal(answer);
  }

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = event.currentTarget.elements.namedItem('code');
    const code = input instanceof HTMLInputElement ? input.value.trim() : '';
    clear();
    if (!/^\d{6}$/.test(code)) {
      setMissing(true);
      return;
    }
    setBusy('code');
    const answer = await callAs(api, IDENTITY_AUTH_CONFIRM_EMAIL_CODE, { code }, confirmedSchema);
    if (!mounted.current) return;
    setBusy(null);
    if (answer.ok) setStatus('verified');
    else {
      if (input instanceof HTMLInputElement) input.value = '';
      setRefusal(answer);
    }
  }

  async function check() {
    if (busy) return;
    setBusy('check');
    clear();
    setUnread(false);
    const me = await fetchMe(api);
    if (!mounted.current) return;
    setBusy(null);
    if (me.kind !== 'ok' || me.userId !== userId) setUnread(true);
    else if (me.emailVerified === true) setStatus('verified');
    else setStill(true);
  }

  if (status === 'unknown') return null;
  if (status === 'verified') {
    return (
      <section aria-label={t('label')}>
        <p role="status">{t('verified')}</p>
      </section>
    );
  }
  const code = refusal?.code;
  const seconds = refusal?.retryAfterSeconds;
  const problem = missing
    ? t('codeMissing')
    : code === 'auth.email_confirm_rate_limited'
      ? seconds
        ? t('auth.email_confirm_rate_limited', { minutes: Math.max(1, Math.ceil(seconds / 60)) })
        : t('auth.email_confirm_rate_limited_plain')
      : code === 'auth.email_confirm_resend_too_soon'
        ? seconds
          ? t('auth.email_confirm_resend_too_soon', { seconds })
          : t('auth.email_confirm_resend_too_soon_plain')
        : code && WORDED.has(code)
          ? t(code as 'vendor.email')
          : null;
  return (
    <section aria-labelledby="verify-email-title">
      <h2 id="verify-email-title">{t('title')}</h2>
      <p>{t('body')}</p>
      {sent && <p role="status">{t('sent')}</p>}
      {still && <p role="status">{t('stillUnverified')}</p>}
      {unread && <p role="alert">{t('unread')}</p>}
      {problem ? (
        <p role="alert">
          {problem} {code && <RefusalReference code={code} />}
        </p>
      ) : (
        refusal && <Failure result={refusal} />
      )}
      {/* The code field stays, so a code mailed before a reload or a later visit can still be typed; it goes only when
          no mail can be sent at all. */}
      {code !== 'vendor.email' && code !== 'auth.email_confirm_unwired' && (
        <form className="lt-toolbar" onSubmit={(event) => void enter(event)}>
          <Field
            label={t('code')}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            disabled={busy !== null}
          />
          <Button tone="primary" type="submit" disabled={busy !== null}>
            {busy === 'code' ? t('confirming') : t('confirm')}
          </Button>
        </form>
      )}
      <Button tone={sent ? 'secondary' : 'primary'} onClick={() => void send()} disabled={busy !== null}>
        {busy === 'send' ? t('sending') : t('send')}
      </Button>{' '}
      {sent && (
        <Button tone="secondary" onClick={() => void check()} disabled={busy !== null}>
          {busy === 'check' ? t('checking') : t('check')}
        </Button>
      )}
    </section>
  );
}
