// volt-room: /appeal
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useMounted } from '../../shared/outside';
import { Button, Field, TextArea } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import type { Refusal, RoomState } from '@intafaced/ui/lit/templates';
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

/**
 * /appeal : a staff-frozen person's appeal (I-account-lifecycle-12, J-identity-11 #5), on the flow template. They cannot
 * sign in, so the form takes the sign-in name and the password or a passkey, which identity checks exactly as sign-in does (a wrong one is
 * the sign-in refusal), and files an appeal of the freeze. Nothing here signs in or lifts anything; staff decide and the
 * person is mailed the decision. The password is never kept by the page after it is sent. A refusal is the template's.
 */
export function AppealSignedOut() {
  const { t } = appealSignedOutCopy.useCopy();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [done, setDone] = useState<Appeal | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  // One key per appeal being written: a retry after a lost answer is the same appeal.
  const requestKey = useRef<string>(crypto.randomUUID());
  const mounted = useMounted();
  const formRef = useRef<HTMLFormElement | null>(null);

  function written() {
    const form = new FormData(formRef.current ?? undefined);
    const identifier = String(form.get('appeal-identifier') ?? '').trim();
    const text = String(form.get('appeal-text') ?? '').trim();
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

  const state: RoomState = useMemo(() => {
    if (!failed) return { kind: 'ready' };
    const code = failed.code;
    const refusal: Refusal =
      code && APPEAL_REFUSALS.has(code)
        ? { variant: 'refused', title: t('refusedOther'), body: t(`refused_${code}` as never), reference: code }
        : {
            variant: failed.reason === 'unreachable' || failed.reason === 'uncertain' ? 'unreachable' : 'refused',
            title: t('refusedOther'),
            body: failed.message,
            ...(code ? { reference: code } : {}),
          };
    return { kind: 'ready', partial: { missing: refusal } };
  }, [failed, t]);

  return (
    <FlowTemplate
      title={done ? t('sentTitle') : t('title')}
      description={t('eyebrow')}
      state={state}
      step={
        done ? (
          <div role="status" data-testid="appeal-signed-out__result" data-status={done.status}>
            <p>
              <strong>{t(`status_${done.status}`)}</strong> {t('sentBody')}
            </p>
            <a className="lt-link" href="/login">
              {t('signIn')}
            </a>
          </div>
        ) : (
          <form className="lt-stack" ref={formRef} onSubmit={submit} data-testid="appeal-signed-out__form" noValidate>
            <p>{t('intro')}</p>
            <Field id="appeal-identifier" name="appeal-identifier" label={t('identifier')} autoComplete="username" />
            <Field
              id="appeal-password"
              name="appeal-password"
              label={t('password')}
              type="password"
              autoComplete="current-password"
              hint={t('passwordHint')}
            />
            <TextArea
              id="appeal-text"
              name="appeal-text"
              label={t('text')}
              maxLength={APPEAL_TEXT_MAX}
              hint={t('textHint', { max: String(APPEAL_TEXT_MAX) })}
            />
            {missing && <p role="alert">{t('missing')}</p>}
            <Button tone="primary" type="submit" disabled={busy}>
              {busy ? t('sending') : t('send')}
            </Button>
            <OwnerPasskey
              disabled={busy}
              identifier={() => {
                const appeal = written();
                setMissing(!appeal);
                return appeal?.identifier ?? null;
              }}
              onAnswer={(passkey) => void send({ passkey })}
            />
          </form>
        )
      }
      help={
        <p>
          <a className="lt-link" href="/help">
            {t('help')}
          </a>
        </p>
      }
    />
  );
}
