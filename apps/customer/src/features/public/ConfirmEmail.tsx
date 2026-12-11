// volt-room: /confirm-email
import { useState } from 'react';
import { useMounted } from '../../shared/outside';
import { useLinkToken } from '../../shared/link-token';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { confirmEmailCopy } from './confirm-email-copy';
import { IDENTITY_AUTH_CONFIRM_EMAIL } from '@intafaced/contracts/identity-auth-procedures';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function ConfirmEmail() {
  const { t } = confirmEmailCopy.useCopy();
  const { api } = useSession();
  const token = useLinkToken();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await api.call(IDENTITY_AUTH_CONFIRM_EMAIL, { token });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone(true);
    else setRefusal(answer);
  }

  const dead: 'expired' | 'used' | 'dead' | null =
    refusal?.code === 'auth.email_confirm_expired'
      ? 'expired'
      : refusal?.code === 'auth.email_confirm_used'
        ? 'used'
        : !token || refusal?.code === 'auth.email_confirm_invalid'
          ? 'dead'
          : null;
  return (
    <FlowTemplate
      title={done ? t('doneTitle') : dead ? t(`${dead}Title`) : t('title')}
      description={t('eyebrow')}
      state={{ kind: 'ready' }}
      step={
        done ? (
          <p role="status">
            {t('doneBody')}{' '}
            <a className="lt-link" href="/uc/account">
              {t('toAccount')}
            </a>
          </p>
        ) : dead ? (
          <div className="lt-refusal" role="alert">
            <p className="lt-refusal-body">{t(`${dead}Body`)}</p>
            <a className="lt-link" href="/uc/account">
              {t('toAccount')}
            </a>
          </div>
        ) : (
          <div className="lt-stack">
            <p className="lt-muted">{t('intro')}</p>
            <div className="lt-actions">
              <Button tone="primary" onClick={() => void confirm()} disabled={busy}>
                {busy ? t('confirming') : t('confirm')}
              </Button>
            </div>
            {refusal?.code === 'auth.email_confirm_unwired' ? (
              <p className="lt-refusal" role="alert">
                {t('unwired')} <RefusalReference code={refusal.code} />
              </p>
            ) : (
              refusal && <FailureNote result={refusal} />
            )}
          </div>
        )
      }
    />
  );
}
