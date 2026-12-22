import { useState } from 'react';
import { useMounted } from '../../shared/outside';
import { useLinkToken } from '../../shared/link-token';
import { usePreferences } from '../../shared/preferences';
import { dates } from '../../data';
import { Key, useAppProduct } from '@intafaced/ui/app';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { freezeConfirmCopy } from './freeze-confirm-copy';
import { WayInNote } from './way-in-desk/WayInNote';
import { IDENTITY_FREEZE_LINK_REDEEM } from '@intafaced/contracts/identity-freeze-link-procedures';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Done = { since: string; firstUse: boolean; frozenNow: boolean };

export function FreezeConfirm() {
  const { t } = freezeConfirmCopy.useCopy();
  const { timeZone } = usePreferences();
  const { api } = useSession();
  const token = useLinkToken('hash');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();

  async function freeze() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await api.call(IDENTITY_FREEZE_LINK_REDEEM, { token });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone({ since: answer.data.since, firstUse: answer.data.firstUse, frozenNow: answer.data.frozenNow });
    else setRefusal(answer);
  }

  const dead = !token || refusal?.code === 'identity.freeze_link_invalid';
  const title = done ? (done.firstUse ? t('doneTitle') : t('usedTitle')) : dead ? t('deadTitle') : t('title');
  const desktop = useAppProduct() === 'desktop';
  if (desktop && done)
    return (
      <WayInNote
        title={title}
        room="freeze-confirm"
        keys={
          <Key variant="lime" href="/login">
            {t('signIn')}
          </Key>
        }
      >
        <p role="status" data-testid="freeze-link-result" data-first-use={String(done.firstUse)} data-frozen-now={String(done.frozenNow)}>
          {done.firstUse ? t('doneBody') : t('usedBody')} <time dateTime={done.since}>{dates.stamp(done.since, timeZone)}</time>.{' '}
          {done.frozenNow ? null : t('liftedNow')}
        </p>
      </WayInNote>
    );
  if (desktop && dead)
    return (
      <WayInNote
        title={title}
        room="freeze-confirm"
        keys={
          <>
            <Key variant="lime" href="/login">
              {t('signIn')}
            </Key>
            <Key variant="line" href="/cannot-sign-in">
              {t('help')}
            </Key>
          </>
        }
      >
        <p role="alert">{t('deadBody')}</p>
      </WayInNote>
    );
  if (desktop)
    return (
      <WayInNote
        title={title}
        room="freeze-confirm"
        keys={
          <Key variant="lime" onPress={() => void freeze()} disabled={busy}>
            {busy ? t('freezing') : t('freeze')}
          </Key>
        }
      >
        <p>{t('intro')}</p>
        {refusal && <FailureNote result={refusal} />}
      </WayInNote>
    );
  return (
    <FlowTemplate
      title={title}
      description={t('eyebrow')}
      state={{ kind: 'ready' }}
      step={
        done ? (
          <p role="status" data-testid="freeze-link-result" data-first-use={String(done.firstUse)} data-frozen-now={String(done.frozenNow)}>
            {done.firstUse ? t('doneBody') : t('usedBody')} <time dateTime={done.since}>{dates.stamp(done.since, timeZone)}</time>.{' '}
            {done.frozenNow ? null : <>{t('liftedNow')} </>}
            <a className="lt-link" href="/login">
              {t('signIn')}
            </a>
          </p>
        ) : dead ? (
          <div className="lt-refusal" role="alert">
            <p className="lt-refusal-body">{t('deadBody')}</p>
            <a className="lt-link" href="/cannot-sign-in">
              {t('help')}
            </a>
          </div>
        ) : (
          <div className="lt-stack">
            <p className="lt-muted">{t('intro')}</p>
            <div className="lt-actions">
              <Button tone="primary" onClick={() => void freeze()} disabled={busy}>
                {busy ? t('freezing') : t('freeze')}
              </Button>
            </div>
            {refusal && <FailureNote result={refusal} />}
          </div>
        )
      }
    />
  );
}
