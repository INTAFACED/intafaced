import { useState } from 'react';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Col, Key } from '@intafaced/ui/app';
import { Failure, PageBanner } from './security-parts';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { mfaResetWaitingCopy as copy } from './mfa-reset-waiting-copy';
import { IDENTITY_MFA_RESET_STATUS, IDENTITY_MFA_RESET_CANCEL } from '@intafaced/contracts/identity-mfa-reset-procedures';
import { useMounted } from '../../shared/outside';

export function MfaResetWaiting() {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'stopped' | 'gone' | null>(null);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [delegated, setDelegated] = useState(false);
  const mounted = useMounted();
  const { resource, reload } = useResource(
    (signal) =>
      userId ? api.call(IDENTITY_MFA_RESET_STATUS, undefined, { signal }) : Promise.resolve({ ok: true as const, data: { waiting: null } }),
    `mfa-reset:${userId}`,
  );

  async function stop() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setDelegated(false);
    try {
      const answer = await api.call(IDENTITY_MFA_RESET_CANCEL, {});
      if (!mounted.current) return;
      if (!answer.ok) {
        if (answer.reason !== 'uncertain' && answer.code === 'identity.delegated_refused') setDelegated(true);
        else setFailure(answer);
        return;
      }
      setNote(answer.data.cancelled ? 'stopped' : 'gone');
      reload();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const waiting = resource.status === 'ready' ? resource.data.waiting : null;
  if (resource.status !== 'failed' && !waiting && !note) return null;
  return (
    <Col span={12}>
      <PageBanner
        testId="security__card"
        label={t('title')}
        lang={languageFor('title')}
        icon="clock"
        title={waiting ? t('waiting') : resource.status === 'failed' ? t('unread') : t('reset')}
        words={
          <>
            {waiting && (
              <>
                <p role="alert">{t('body', { time: stamp(waiting.completesAt, timeZone) })}</p>
                <p>
                  {t('asked', { time: stamp(waiting.waitingSince, timeZone) })} {t('notYou')}
                </p>
              </>
            )}
            {note && <p role="status">{t(note)}</p>}
            {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
            {failure && <Failure result={failure} />}
            {delegated && (
              <p role="alert" data-testid="mfa-reset-delegated">
                {t('refusedDelegated')}
              </p>
            )}
          </>
        }
        actions={
          waiting ? (
            <Key variant="grey" disabled={busy} onClick={() => void stop()}>
              {busy ? t('stopping') : t('stop')}
            </Key>
          ) : undefined
        }
      />
    </Col>
  );
}
