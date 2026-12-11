import { useId, useState, type Ref } from 'react';
import { useMounted } from '../../shared/outside';
import { useLinkToken } from '../../shared/link-token';
import { Button } from '@intafaced/ui/lit';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { supportRecoveryCopy } from './support-recovery-copy';
import { IDENTITY_SUPPORT_RECOVERY_REDEEM } from '@intafaced/contracts/identity-support-recovery-procedures';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export type GetBackInPart = 'locked-out' | 'recovery-link';

export function getBackInPart(search: string): GetBackInPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'locked-out' || at === 'recovery-link' ? at : undefined;
}

export function LockedOutCard({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = supportRecoveryCopy.useCopy();
  const heading = useId();
  return (
    <section id="locked-out" className="lt-stack" aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {t('title')}
      </h2>
      <p className="lt-muted">{t('intro')}</p>
      <h3>{t('stepsHeading')}</h3>
      <ol>
        <li>{t('stepCase')}</li>
        <li>{t('stepApprove')}</li>
        <li>{t('stepLink')}</li>
        <li>{t('stepAfter')}</li>
      </ol>
      <p className="lt-note" role="note">
        {t('never')}
      </p>
    </section>
  );
}

export function RecoveryLinkPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = supportRecoveryCopy.useCopy();
  const { api } = useSession();
  const token = useLinkToken();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();
  const heading = useId();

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
    <section id="recovery-link" className="lt-stack" aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {done ? t('doneTitle') : dead ? t('deadTitle') : t('recoverTitle')}
      </h2>
      {done ? (
        <p role="status">
          {t('doneBody')}{' '}
          <a className="lt-link" href="/login">
            {t('signIn')}
          </a>
        </p>
      ) : dead ? (
        <div className="lt-refusal" role="alert">
          <p className="lt-refusal-body">{t('deadBody')}</p>
          <a className="lt-link" href="#locked-out">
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
              {t('locked')} <RefusalReference code={refusal.code} />
            </p>
          ) : refusal?.code === 'auth.codes_unwired' ? (
            <p className="lt-refusal" role="alert">
              {t('unwired')} <RefusalReference code={refusal.code} />
            </p>
          ) : (
            refusal && <FailureNote result={refusal} />
          )}
        </div>
      )}
    </section>
  );
}
