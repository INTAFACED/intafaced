import { useRef } from 'react';
import { Icon, Key, TextField } from '@intafaced/ui/app';
import { FailureNote } from '../../shared/failure-note';
import { OwnerPasskey, useSession } from '../session';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { mfaResetCopy } from './mfa-reset-copy';
import { formValue, TO_SUPPORT, useMfaReset, worded } from './use-mfa-reset';
import { WayInLede, WayInRefusal } from './way-in/WayInFrame';
import { IDENTITY_MFA_RESET_CONFIRM, IDENTITY_MFA_RESET_START } from '@intafaced/contracts/identity-mfa-reset-procedures';

export function MfaReset({ identifier, onBack }: { identifier: string; onBack: () => void }) {
  const { t, languageFor } = mfaResetCopy.useCopy();
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const when = (iso: string) => stamp(iso, timeZone);
  const { view, busy, refusal, run, send, again } = useMfaReset();
  const start = useRef<HTMLFormElement | null>(null);

  const code = refusal?.code;
  return (
    <section className="app-wi__form" data-testid="public-auth-mfa-reset" aria-labelledby="mfa-reset-title">
      <h2 id="mfa-reset-title" className="app-head" lang={languageFor('title')}>
        {t('title')}
      </h2>
      {view?.state === 'waiting' ? (
        <div className="app-wi__form">
          <div className="app-receipt">
            <span className="app-receipt__mark" data-obsidian-check="true" aria-hidden="true">
              <Icon name="check" />
            </span>
          </div>
          <p className="app-body" role="status" lang={languageFor('waiting')}>
            <strong>{t('waiting', { time: when(view.completesAt) })}</strong>
          </p>
          <p className="app-label app-t2" lang={languageFor('told')}>
            {t('told', { email: view.told.email })}
          </p>
          {view.told.also.length > 0 && (
            <p className="app-label app-t2" lang={languageFor('toldAlso')}>
              {t('toldAlso', { emails: view.told.also.join(', ') })}
            </p>
          )}
          {view.told.sms && (
            <p className="app-label app-t2" lang={languageFor('noSms')}>
              {t('noSms')}
            </p>
          )}
          <p className="app-label app-t2" lang={languageFor('notYou')}>
            {t('notYou')}
          </p>
          <p className="app-label app-t2" lang={languageFor('after')}>
            {t('after')}
          </p>
        </div>
      ) : view?.state === 'code_sent' ? (
        <form
          className="app-wi__form"
          onSubmit={(event) =>
            void send(event, (form) => {
              const input = { resetId: view.resetId, code: formValue(form, 'mfaResetCode') };
              return () => api.call(IDENTITY_MFA_RESET_CONFIRM, input);
            })
          }
        >
          <WayInLede role="status">
            <span lang={languageFor('mailed')}>{t('mailed', { email: view.email, time: when(view.codeExpiresAt) })}</span>
          </WayInLede>
          <TextField label={t('code')} formName="mfaResetCode" inputMode="numeric" autoComplete="one-time-code" required disabled={busy} />
          <div className="app-keys">
            <Key variant="lime" type="submit" disabled={busy}>
              {busy ? t('confirming') : t('confirm')}
            </Key>
            <Key variant="quiet" disabled={busy} onClick={again}>
              {t('newCode')}
            </Key>
          </div>
        </form>
      ) : (
        <form
          ref={start}
          className="app-wi__form"
          onSubmit={(event) =>
            void send(event, (form) => {
              const input = { identifier: formValue(form, 'mfaResetIdentifier'), password: formValue(form, 'mfaResetPassword') };
              return () => api.call(IDENTITY_MFA_RESET_START, input);
            })
          }
        >
          <WayInLede>
            <span lang={languageFor('intro')}>{t('intro')}</span>
          </WayInLede>
          <TextField
            label={t('identifier')}
            formName="mfaResetIdentifier"
            autoComplete="username"
            required
            defaultValue={identifier}
            disabled={busy}
          />
          <TextField
            label={t('password')}
            formName="mfaResetPassword"
            type="password"
            autoComplete="current-password"
            required
            disabled={busy}
          />
          <div className="app-keys">
            <Key variant="lime" type="submit" disabled={busy}>
              {busy ? t('sending') : t('send')}
            </Key>
            <OwnerPasskey
              look="app"
              disabled={busy}
              identifier={() => {
                const field = start.current?.elements.namedItem('mfaResetIdentifier');
                return field instanceof HTMLInputElement && field.reportValidity() ? field.value.trim() : null;
              }}
              onAnswer={(passkey) => {
                const name = start.current ? formValue(start.current, 'mfaResetIdentifier') : '';
                void run(() => api.call(IDENTITY_MFA_RESET_START, { identifier: name, passkey }));
              }}
            />
          </div>
        </form>
      )}
      {refusal &&
        (worded(code) && refusal.reason !== 'uncertain' ? (
          <WayInRefusal testId="failure">
            <p lang={languageFor(code)}>{t(code)}</p>
            {TO_SUPPORT.has(code) && (
              <a className="app-link" href="/help" lang={languageFor('support')}>
                {t('support')}
              </a>
            )}
          </WayInRefusal>
        ) : (
          <FailureNote result={refusal} />
        ))}
      <div className="app-keys">
        <Key variant="grey" onClick={onBack}>
          {t('back')}
        </Key>
      </div>
    </section>
  );
}
