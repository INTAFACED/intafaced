import { useRef, useState, type Ref } from 'react';
import { CodeField, Door, Key, Lines, TextField } from '@intafaced/ui/app';
import { IDENTITY_MFA_RESET_CONFIRM, IDENTITY_MFA_RESET_START } from '@intafaced/contracts/identity-mfa-reset-procedures';
import { useFocusStep } from '../../shared/focus-step';
import { FailureNote } from '../../shared/failure-note';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { OwnerPasskey, useSession } from '../session';
import { CardRefusal, GetBackInCard } from './GetBackInFrame';
import { mfaResetCopy } from './mfa-reset-copy';
import { windowWords } from './password-recovery';
import { formValue, TO_SUPPORT, useMfaReset, worded } from './use-mfa-reset';

export function SecondStepPart({
  headingRef,
  waitSeconds,
  signInHref,
  onSupport,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  waitSeconds: number | null;
  signInHref: string;
  onSupport: () => void;
}) {
  const { t } = mfaResetCopy.useCopy();
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const { view, busy, refusal, run, send, again } = useMfaReset();
  const [identifier, setIdentifier] = useState<string | null>(null);
  const proof = useRef<HTMLFormElement | null>(null);
  useFocusStep([identifier !== null], () => proof.current?.querySelector('input') ?? null);
  const code = refusal?.code;
  const refused = !refusal ? null : worded(code) && refusal.reason !== 'uncertain' ? (
    <>
      <CardRefusal name={t(code)} />
      {TO_SUPPORT.has(code) && (
        <div className="app-gbi__doors">
          <Door onPress={onSupport}>{t('support')}</Door>
        </div>
      )}
    </>
  ) : (
    <FailureNote result={refusal} />
  );

  if (view?.state === 'waiting')
    return (
      <GetBackInCard
        title={t('title')}
        headingRef={headingRef}
        lede={t('waiting', { time: stamp(view.completesAt, timeZone) })}
        done
        action={
          <Key variant="lime" href={signInHref}>
            {t('back')}
          </Key>
        }
      >
        <p className="app-gbi__lede">{t('told', { email: view.told.email })}</p>
        {view.told.also.length > 0 && <p className="app-gbi__lede">{t('toldAlso', { emails: view.told.also.join(', ') })}</p>}
        {view.told.sms && <p className="app-gbi__lede">{t('noSms')}</p>}
        <p className="app-gbi__lede">{t('notYou')}</p>
        <p className="app-gbi__lede">{t('after')}</p>
      </GetBackInCard>
    );
  if (view?.state === 'code_sent')
    return (
      <GetBackInCard
        title={t('title')}
        headingRef={headingRef}
        lede={t('mailed', { email: view.email, time: stamp(view.codeExpiresAt, timeZone) })}
        onSubmit={(event) =>
          void send(event, (form) => {
            const input = { resetId: view.resetId, code: formValue(form, 'mfaResetCode') };
            return () => api.call(IDENTITY_MFA_RESET_CONFIRM, input);
          })
        }
        action={
          <Key variant="lime" type="submit" disabled={busy}>
            {busy ? t('confirming') : t('confirm')}
          </Key>
        }
      >
        <CodeField label={t('code')} formName="mfaResetCode" autoComplete="one-time-code" required disabled={busy} named />
        {refused}
        <div className="app-gbi__doors">
          <Door onPress={again} disabled={busy}>
            {t('newCode')}
          </Door>
        </div>
      </GetBackInCard>
    );
  if (identifier !== null)
    return (
      <GetBackInCard
        key="proof"
        title={t('title')}
        headingRef={headingRef}
        lede={t('proof')}
        formRef={proof}
        onSubmit={(event) =>
          void send(event, (form) => {
            const input = { identifier, password: formValue(form, 'mfaResetPassword') };
            return () => api.call(IDENTITY_MFA_RESET_START, input);
          })
        }
        step={t('order')}
        action={
          <Key variant="lime" type="submit" disabled={busy}>
            {busy ? t('sending') : t('send')}
          </Key>
        }
      >
        <TextField
          label={t('password')}
          formName="mfaResetPassword"
          type="password"
          autoComplete="current-password"
          required
          disabled={busy}
        />
        <div className="app-keys">
          <OwnerPasskey
            look="app"
            disabled={busy}
            identifier={() => identifier}
            onAnswer={(passkey) => void run(() => api.call(IDENTITY_MFA_RESET_START, { identifier, passkey }))}
          />
        </div>
        {refused}
        <div className="app-gbi__doors">
          <Door
            onPress={() => {
              again();
              setIdentifier(null);
            }}
            disabled={busy}
          >
            {t('otherAccount')}
          </Door>
        </div>
      </GetBackInCard>
    );
  return (
    <GetBackInCard
      key="who"
      title={t('title')}
      headingRef={headingRef}
      lede={t('lede')}
      onSubmit={(event) => {
        event.preventDefault();
        if (event.currentTarget.reportValidity()) setIdentifier(formValue(event.currentTarget, 'mfaResetIdentifier') || null);
      }}
      step={t('order')}
      action={
        <Key variant="lime" type="submit">
          {t('send')}
        </Key>
      }
    >
      <TextField label={t('identifier')} formName="mfaResetIdentifier" autoComplete="username" required />
      <div className="app-box">
        <Lines
          lines={[
            ...(waitSeconds === null ? [] : [{ label: t('waitLine'), value: windowWords(waitSeconds) }]),
            { label: t('toldLine'), value: t('toldValue') },
            { label: t('stopLine'), value: t('stopValue') },
          ]}
        />
      </div>
    </GetBackInCard>
  );
}
