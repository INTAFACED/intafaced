// volt-room: /recover-account
import { useState } from 'react';
import { useMounted } from '../../shared/outside';
import { useLinkToken } from '../../shared/link-token';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { supportRecoveryCopy } from './support-recovery-copy';
import { IDENTITY_SUPPORT_RECOVERY_REDEEM } from '@intafaced/contracts/identity-support-recovery-procedures';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function RecoverAccount() {
  const { t } = supportRecoveryCopy.useCopy();
  const { api } = useSession();
  const token = useLinkToken();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();

  async function recover() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await api.call(IDENTITY_SUPPORT_RECOVERY_REDEEM, { token });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone(true);
    else setRefusal(answer);
  }

  const dead = !token || refusal?.code === 'identity.support_recovery_link_invalid';
  return (
    <FlowTemplate
      title={done ? t('doneTitle') : dead ? t('deadTitle') : t('recoverTitle')}
      description={t('eyebrow')}
      state={{ kind: 'ready' }}
      step={
        done ? (
          <p role="status">
            {t('doneBody')}{' '}
            <a className="lt-link" href="/login">
              {t('signIn')}
            </a>
          </p>
        ) : dead ? (
          <div className="lt-refusal" role="alert">
            <p className="lt-refusal-body">{t('deadBody')}</p>
            <a className="lt-link" href="/cannot-sign-in">
              {t('link')}
            </a>
          </div>
        ) : (
          <div className="lt-stack">
            <p className="lt-muted">{t('recoverIntro')}</p>
            <div className="lt-actions">
              <Button tone="primary" onClick={() => void recover()} disabled={busy}>
                {busy ? t('recovering') : t('recover')}
              </Button>
            </div>
            {refusal?.code === 'identity.security_locked' ? (
              <p className="lt-refusal" role="alert">
                {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
                {t('locked')} <small lang="zxx">{refusal.code}</small>
              </p>
            ) : refusal?.code === 'auth.codes_unwired' ? (
              <p className="lt-refusal" role="alert">
                {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
                {t('unwired')} <small lang="zxx">{refusal.code}</small>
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
