import { useRef, useState, type FormEvent } from 'react';
import { useMounted } from '../../shared/outside';
import { type MfaResetView } from '@intafaced/contracts/identity';
import { Button, Field } from '@intafaced/ui/lit';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { OwnerPasskey, useSession } from '../session';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { mfaResetCopy } from './mfa-reset-copy';
import { IDENTITY_MFA_RESET_CONFIRM, IDENTITY_MFA_RESET_START } from '@intafaced/contracts/identity-mfa-reset-procedures';

type View = MfaResetView;
type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

const WORDED = [
  'identity.mfa_reset_unconfigured',
  'identity.mfa_reset_no_proved_address',
  'identity.mfa_reset_not_enrolled',
  'identity.security_locked',
  'auth.invalid_credentials',
  'auth.code_invalid',
  'auth.code_expired',
  'auth.too_many_attempts',
  'auth.codes_unwired',
  'vendor.email',
] as const;
type Worded = (typeof WORDED)[number];
const worded = (code: string | undefined): code is Worded => (WORDED as readonly string[]).includes(code ?? '');
/** Refusals that only Support can answer: the page points there. */
const TO_SUPPORT = new Set<string>([
  'identity.mfa_reset_unconfigured',
  'identity.mfa_reset_no_proved_address',
  'identity.security_locked',
  'auth.codes_unwired',
  'vendor.email',
]);

/**
 * "I lost my authenticator" on /login (I-signin-sessions-12, J-identity-05 #2): the locked-out reset. The password or a passkey
 * again, then the mailed code, then the waiting time with who was told. A blank waiting setting refuses and points to Support.
 * Nothing typed here is kept in state after it is sent, in storage or in logs.
 */
export function MfaReset({ identifier, onBack }: { identifier: string; onBack: () => void }) {
  const { t, languageFor } = mfaResetCopy.useCopy();
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const when = (iso: string) => stamp(iso, timeZone);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();
  const start = useRef<HTMLFormElement | null>(null);

  async function send(event: FormEvent<HTMLFormElement>, read: (form: HTMLFormElement) => () => Promise<ApiResult<View>>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const ask = read(form);
    form.querySelectorAll<HTMLInputElement>('input[type=password], input[name=mfaResetCode]').forEach((field) => (field.value = ''));
    await run(ask);
  }
  async function run(ask: () => Promise<ApiResult<View>>) {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await ask();
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setView(answer.data);
    else setRefusal(answer);
  }
  const value = (form: HTMLFormElement, name: string) => {
    const field = form.elements.namedItem(name);
    return field instanceof HTMLInputElement ? field.value.trim() : '';
  };

  const code = refusal?.code;
  return (
    <section className="lt-stack" data-testid="public-auth-mfa-reset" aria-labelledby="mfa-reset-title">
      <h2 id="mfa-reset-title" lang={languageFor('title')}>
        {t('title')}
      </h2>
      {view?.state === 'waiting' ? (
        <div className="lt-stack">
          <p className="lt-note" role="status" lang={languageFor('waiting')}>
            <strong>{t('waiting', { time: when(view.completesAt) })}</strong>
          </p>
          <p lang={languageFor('told')}>{t('told', { email: view.told.email })}</p>
          {view.told.also.length > 0 && <p lang={languageFor('toldAlso')}>{t('toldAlso', { emails: view.told.also.join(', ') })}</p>}
          {view.told.sms && <p lang={languageFor('noSms')}>{t('noSms')}</p>}
          <p lang={languageFor('notYou')}>{t('notYou')}</p>
          <p lang={languageFor('after')}>{t('after')}</p>
        </div>
      ) : view?.state === 'code_sent' ? (
        <form
          className="lt-stack"
          onSubmit={(event) =>
            void send(event, (form) => {
              const input = { resetId: view.resetId, code: value(form, 'mfaResetCode') };
              return () => api.call(IDENTITY_MFA_RESET_CONFIRM, input);
            })
          }
        >
          <p role="status" lang={languageFor('mailed')}>
            {t('mailed', { email: view.email, time: when(view.codeExpiresAt) })}
          </p>
          <Field label={t('code')} name="mfaResetCode" inputMode="numeric" autoComplete="one-time-code" required disabled={busy} />
          <div className="lt-actions">
            <Button tone="primary" type="submit" disabled={busy}>
              {busy ? t('confirming') : t('confirm')}
            </Button>
            <Button
              tone="quiet"
              disabled={busy}
              onClick={() => {
                setRefusal(null);
                setView(null);
              }}
            >
              {t('newCode')}
            </Button>
          </div>
        </form>
      ) : (
        <form
          ref={start}
          className="lt-stack"
          onSubmit={(event) =>
            void send(event, (form) => {
              const input = { identifier: value(form, 'mfaResetIdentifier'), password: value(form, 'mfaResetPassword') };
              return () => api.call(IDENTITY_MFA_RESET_START, input);
            })
          }
        >
          <p lang={languageFor('intro')}>{t('intro')}</p>
          <Field
            label={t('identifier')}
            name="mfaResetIdentifier"
            autoComplete="username"
            required
            defaultValue={identifier}
            disabled={busy}
          />
          <Field label={t('password')} name="mfaResetPassword" type="password" autoComplete="current-password" required disabled={busy} />
          <div className="lt-actions">
            <Button tone="primary" type="submit" disabled={busy}>
              {busy ? t('sending') : t('send')}
            </Button>
            <OwnerPasskey
              disabled={busy}
              identifier={() => {
                const field = start.current?.elements.namedItem('mfaResetIdentifier');
                return field instanceof HTMLInputElement && field.reportValidity() ? field.value.trim() : null;
              }}
              onAnswer={(passkey) => {
                const name = start.current ? value(start.current, 'mfaResetIdentifier') : '';
                void run(() => api.call(IDENTITY_MFA_RESET_START, { identifier: name, passkey }));
              }}
            />
          </div>
        </form>
      )}
      {refusal &&
        (worded(code) && refusal.reason !== 'uncertain' ? (
          <div data-testid="failure" className="lt-refusal" role="alert">
            <p className="lt-refusal-body" lang={languageFor(code)}>
              {t(code)}
            </p>
            {TO_SUPPORT.has(code) && (
              <a className="lt-link" href="/help" lang={languageFor('support')}>
                {t('support')}
              </a>
            )}
          </div>
        ) : (
          <FailureNote result={refusal} />
        ))}
      <div className="lt-actions">
        <Button tone="secondary" onClick={onBack}>
          {t('back')}
        </Button>
      </div>
    </section>
  );
}
