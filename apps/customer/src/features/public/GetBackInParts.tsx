import { useId, useState, type Ref } from 'react';
import { useMounted } from '../../shared/outside';
import { useLinkToken } from '../../shared/link-token';
import { Door, Key } from '@intafaced/ui/app';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { appealSignedOutCopy } from './appeal-signed-out-copy';
import { supportRecoveryCopy } from './support-recovery-copy';
import { IDENTITY_SUPPORT_RECOVERY_REDEEM } from '@intafaced/contracts/identity-support-recovery-procedures';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export type GetBackInPart = 'locked-out' | 'recovery-link' | 'appeal';

export function getBackInPart(search: string): GetBackInPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'locked-out' || at === 'recovery-link' || at === 'appeal' ? at : undefined;
}

export function LockedOutCard({ headingRef, appealDoor }: { headingRef?: Ref<HTMLHeadingElement>; appealDoor: boolean }) {
  const { t } = supportRecoveryCopy.useCopy();
  const { t: appeal } = appealSignedOutCopy.useCopy();
  const heading = useId();
  return (
    <section id="locked-out" className="app-panel" aria-labelledby={heading}>
      <div className="app-panel__head">
        <h2 className="app-head" id={heading} ref={headingRef} tabIndex={-1}>
          {t('title')}
        </h2>
      </div>
      <div className="app-panel__body">
        <p className="app-t2">{t('intro')}</p>
        <h3 className="app-label app-t2">{t('stepsHeading')}</h3>
        <ol>
          <li>{t('stepCase')}</li>
          <li>{t('stepApprove')}</li>
          <li>{t('stepLink')}</li>
          <li>{t('stepAfter')}</li>
        </ol>
        <p className="app-label app-t2" role="note">
          {t('never')}
        </p>
        {appealDoor ? <Door href="/appeal">{appeal('title')}</Door> : null}
      </div>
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
    <section id="recovery-link" className="app-panel" aria-labelledby={heading}>
      <div className="app-panel__head">
        <h2 className="app-head" id={heading} ref={headingRef} tabIndex={-1}>
          {done ? t('doneTitle') : dead ? t('deadTitle') : t('recoverTitle')}
        </h2>
      </div>
      {done ? (
        <div className="app-panel__body">
          <p role="status">{t('doneBody')}</p>
          <div className="app-keys">
            <Key variant="lime" href="/login">
              {t('signIn')}
            </Key>
          </div>
        </div>
      ) : dead ? (
        <div className="app-panel__body" role="alert">
          <p className="app-t2">{t('deadBody')}</p>
          <a className="app-link" href="#locked-out">
            {t('link')}
          </a>
        </div>
      ) : (
        <div className="app-panel__body">
          <p className="app-t2">{t('recoverIntro')}</p>
          <div className="app-keys">
            <Key variant="lime" onClick={() => void recover()} aria-disabled={busy || undefined}>
              {busy ? t('recovering') : t('recover')}
            </Key>
          </div>
          {refusal?.code === 'identity.security_locked' ? (
            <p className="app-t2" role="alert">
              {t('locked')} <RefusalReference code={refusal.code} />
            </p>
          ) : refusal?.code === 'auth.codes_unwired' ? (
            <p className="app-t2" role="alert">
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
