import { useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { useMounted } from '../../shared/outside';
import { RefusalReference } from '../../shared/refusal-reference';
import { Fail, Fields, Key, TextAreaField, TextField } from '@intafaced/ui/app';
import { APPEAL_TEXT_MAX, type Appeal } from '@intafaced/contracts/identity-appeals';
import { OwnerPasskey, useSession, type PasskeyAssertion } from '../session';
import type { ApiResult } from '../../shared/api';
import { appealSignedOutCopy } from './appeal-signed-out-copy';
import { IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT } from '@intafaced/contracts/identity-account-appeal-procedures';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
const APPEAL_REFUSALS = new Set([
  'identity.appeal_open',
  'identity.appeal_window_unset',
  'identity.appeal_window_closed',
  'identity.appeal_no_restriction',
  'identity.appeal_setter_unknown',
  'identity.appeal_sign_in',
  'identity.appeal_not_allowed',
  'identity.appeal_request_conflict',
]);

export function AppealPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = appealSignedOutCopy.useCopy();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const [done, setDone] = useState<Appeal | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const requestKey = useRef<string>(crypto.randomUUID());
  const mounted = useMounted();
  const formRef = useRef<HTMLFormElement | null>(null);
  const heading = useId();

  function written() {
    const form = new FormData(formRef.current ?? undefined);
    const identifier = String(form.get('appeal-identifier') ?? '').trim();
    const text = reason.trim();
    return identifier && text ? { identifier, text } : null;
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('appeal-password') ?? '');
    if (!password) return setMissing(true);
    void send({ password });
  }

  async function send(proof: { password: string } | { passkey: PasskeyAssertion }) {
    if (busy) return;
    const appeal = written();
    if (!appeal) return setMissing(true);
    setMissing(false);
    setBusy(true);
    setFailed(null);
    const passwordField = formRef.current?.elements.namedItem('appeal-password');
    if (passwordField instanceof HTMLInputElement) passwordField.value = '';
    const answer = await api.call(IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT, {
      ...appeal,
      ...proof,
      clientRequestId: requestKey.current,
    });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone(answer.data);
    else setFailed(answer);
  }

  return (
    <section id="appeal" className="app-panel" aria-labelledby={heading}>
      <div className="app-panel__head">
        <h2 className="app-head" id={heading} ref={headingRef} tabIndex={-1}>
          {done ? t('sentTitle') : t('title')}
        </h2>
      </div>
      {done ? (
        <div className="app-panel__body">
          <p role="status" data-testid="appeal-signed-out__result" data-status={done.status}>
            <strong>{t(`status_${done.status}`)}</strong> {t('sentBody')}
          </p>
          <div className="app-keys">
            <Key variant="lime" href="/login">
              {t('signIn')}
            </Key>
          </div>
        </div>
      ) : (
        <form ref={formRef} method="post" onSubmit={submit} data-testid="appeal-signed-out__form" noValidate>
          <div className="app-panel__body">
            <p className="app-t2">{t('intro')}</p>
            <Fields>
              <TextField label={t('identifier')} formName="appeal-identifier" autoComplete="username" />
              <TextField
                label={t('password')}
                formName="appeal-password"
                type="password"
                autoComplete="current-password"
                hint={t('passwordHint')}
              />
              <TextAreaField
                label={t('text')}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={APPEAL_TEXT_MAX}
                hint={t('textHint', { max: String(APPEAL_TEXT_MAX) })}
              />
            </Fields>
          </div>
          {missing && <Fail name={t('missing')} />}
          {failed && (
            <Fail
              name={t('refusedOther')}
              sub={
                <>
                  {failed.code && APPEAL_REFUSALS.has(failed.code) ? t(`refused_${failed.code}` as never) : failed.message}{' '}
                  <RefusalReference code={failed.code} />
                </>
              }
            />
          )}
          <div className="app-panel__body">
            <div className="app-keys">
              <Key variant="lime" type="submit" disabled={busy}>
                {busy ? t('sending') : t('send')}
              </Key>
              <OwnerPasskey
                look="app"
                disabled={busy}
                identifier={() => {
                  const appeal = written();
                  setMissing(!appeal);
                  return appeal?.identifier ?? null;
                }}
                onAnswer={(passkey) => void send({ passkey })}
              />
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
